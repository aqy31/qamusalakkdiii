(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.CuneiformEngine = factory();
    }
}(typeof self !== 'undefined' ? self : this, function () {
    'use strict';

    const BMP_SIZE = 48;
    const WEDGE_NORM_SIZE = 96;
    const WEDGE_PAD = 6;
    const RAD20 = 20 * Math.PI / 180;
    const SIN20 = Math.sin(RAD20);
    const COS70 = Math.cos(70 * Math.PI / 180);

    function wrapAngle(a) {
        let r = a;
        while (r > Math.PI) r -= Math.PI * 2;
        while (r <= -Math.PI) r += Math.PI * 2;
        return r;
    }

    function angleDiffAbs(a, b) {
        let d = Math.abs(wrapAngle(a - b));
        return d > Math.PI ? Math.PI * 2 - d : d;
    }

    function axisAngleDiff(a, b) {
        let d = Math.abs(wrapAngle(a - b));
        if (d > Math.PI / 2) d = Math.PI - d;
        return d;
    }

    function clamp(v, lo, hi) {
        return v < lo ? lo : (v > hi ? hi : v);
    }

    // -------------------------------------------------------------------------
    // 1. Preprocessing: Downscale, Large-Scale Illumination Norm, Sauvola,
    //    Border-Majority Polarity, Hole-Filling, Despeckling & Ruling-Line Removal
    // -------------------------------------------------------------------------

    function toLuminanceAndResize(inputData, width, height, maxDim) {
        const len = width * height;
        const isRgba = inputData.length >= len * 4;
        const scale = Math.max(width, height) > maxDim ? (maxDim / Math.max(width, height)) : 1;
        const w = Math.max(1, Math.round(width * scale));
        const h = Math.max(1, Math.round(height * scale));
        const lum = new Float32Array(w * h);

        if (scale === 1) {
            if (isRgba) {
                for (let i = 0; i < len; i++) {
                    const p = i * 4;
                    const a = inputData[p + 3];
                    if (a === 0) {
                        lum[i] = 255;
                    } else if (a < 255) {
                        const af = a / 255;
                        const g = 0.299 * inputData[p] + 0.587 * inputData[p + 1] + 0.114 * inputData[p + 2];
                        lum[i] = g * af + 255 * (1 - af);
                    } else {
                        lum[i] = 0.299 * inputData[p] + 0.587 * inputData[p + 1] + 0.114 * inputData[p + 2];
                    }
                }
            } else {
                for (let i = 0; i < len; i++) lum[i] = inputData[i];
            }
            return { lum, width: w, height: h };
        }

        // Box-area downscale preserving thin strokes
        const xRatio = width / w;
        const yRatio = height / h;
        for (let y = 0; y < h; y++) {
            const sy0 = Math.floor(y * yRatio);
            const sy1 = Math.min(height, Math.max(sy0 + 1, Math.ceil((y + 1) * yRatio)));
            for (let x = 0; x < w; x++) {
                const sx0 = Math.floor(x * xRatio);
                const sx1 = Math.min(width, Math.max(sx0 + 1, Math.ceil((x + 1) * xRatio)));
                let sum = 0, cnt = 0;
                for (let sy = sy0; sy < sy1; sy++) {
                    const rowOff = sy * width;
                    for (let sx = sx0; sx < sx1; sx++) {
                        const idx = rowOff + sx;
                        if (isRgba) {
                            const p = idx * 4;
                            const a = inputData[p + 3];
                            if (a === 0) {
                                sum += 255;
                            } else if (a < 255) {
                                const af = a / 255;
                                const g = 0.299 * inputData[p] + 0.587 * inputData[p + 1] + 0.114 * inputData[p + 2];
                                sum += g * af + 255 * (1 - af);
                            } else {
                                sum += 0.299 * inputData[p] + 0.587 * inputData[p + 1] + 0.114 * inputData[p + 2];
                            }
                        } else {
                            sum += inputData[idx];
                        }
                        cnt++;
                    }
                }
                lum[y * w + x] = cnt > 0 ? sum / cnt : 255;
            }
        }
        return { lum, width: w, height: h };
    }

    function buildIntegralImages(lum, w, h) {
        const stride = w + 1;
        const I = new Float64Array(stride * (h + 1));
        const I2 = new Float64Array(stride * (h + 1));
        for (let y = 0; y < h; y++) {
            let rowSum = 0;
            let rowSum2 = 0;
            const yOff = y * w;
            const curRow = (y + 1) * stride;
            const prevRow = y * stride;
            for (let x = 0; x < w; x++) {
                const v = lum[yOff + x];
                rowSum += v;
                rowSum2 += v * v;
                I[curRow + x + 1] = I[prevRow + x + 1] + rowSum;
                I2[curRow + x + 1] = I2[prevRow + x + 1] + rowSum2;
            }
        }
        return { I, I2, stride };
    }

    function boxStatsAt(I, I2, stride, w, h, x, y, r) {
        const x0 = Math.max(0, x - r);
        const y0 = Math.max(0, y - r);
        const x1 = Math.min(w - 1, x + r) + 1;
        const y1 = Math.min(h - 1, y + r) + 1;
        const n = (x1 - x0) * (y1 - y0);
        const sum = I[y1 * stride + x1] - I[y0 * stride + x1] - I[y1 * stride + x0] + I[y0 * stride + x0];
        const sum2 = I2[y1 * stride + x1] - I2[y0 * stride + x1] - I2[y1 * stride + x0] + I2[y0 * stride + x0];
        const mean = sum / n;
        const varVal = Math.max(0, sum2 / n - mean * mean);
        return { mean, std: Math.sqrt(varVal) };
    }

    function fillSmallEnclosedHoles(binary, w, h) {
        const n = w * h;
        const visited = new Uint8Array(n);
        const stack = new Int32Array(n);
        const compBuf = new Int32Array(n);

        // Total foreground area helps bound max glare hole size
        let totalFg = 0;
        for (let i = 0; i < n; i++) if (binary[i]) totalFg++;
        if (totalFg === 0) return;

        // First label 8-connected foreground components so we know each component's area
        const fgLabel = new Int32Array(n);
        const fgAreas = [0];
        let labelId = 0;
        for (let i = 0; i < n; i++) {
            if (binary[i] && fgLabel[i] === 0) {
                labelId++;
                let top = 0, area = 0;
                stack[top++] = i;
                fgLabel[i] = labelId;
                while (top > 0) {
                    const cur = stack[--top];
                    area++;
                    const cx = cur % w;
                    const cy = (cur - cx) / w;
                    for (let dy = -1; dy <= 1; dy++) {
                        const ny = cy + dy;
                        if (ny < 0 || ny >= h) continue;
                        for (let dx = -1; dx <= 1; dx++) {
                            if (dx === 0 && dy === 0) continue;
                            const nx = cx + dx;
                            if (nx < 0 || nx >= w) continue;
                            const ni = ny * w + nx;
                            if (binary[ni] && fgLabel[ni] === 0) {
                                fgLabel[ni] = labelId;
                                stack[top++] = ni;
                            }
                        }
                    }
                }
                fgAreas.push(area);
            }
        }

        // Flood-fill 4-connected background regions; non-border enclosed small holes get filled
        for (let i = 0; i < n; i++) {
            if (binary[i] === 0 && visited[i] === 0) {
                let top = 0, compLen = 0;
                let touchesBorder = false;
                let adjLabel = 0;
                stack[top++] = i;
                visited[i] = 1;
                while (top > 0) {
                    const cur = stack[--top];
                    compBuf[compLen++] = cur;
                    const cx = cur % w;
                    const cy = (cur - cx) / w;
                    if (cx === 0 || cx === w - 1 || cy === 0 || cy === h - 1) touchesBorder = true;
                    // 4-neighbors
                    if (cx > 0) {
                        const ni = cur - 1;
                        if (binary[ni] === 0) {
                            if (!visited[ni]) { visited[ni] = 1; stack[top++] = ni; }
                        } else if (!adjLabel) adjLabel = fgLabel[ni];
                    }
                    if (cx + 1 < w) {
                        const ni = cur + 1;
                        if (binary[ni] === 0) {
                            if (!visited[ni]) { visited[ni] = 1; stack[top++] = ni; }
                        } else if (!adjLabel) adjLabel = fgLabel[ni];
                    }
                    if (cy > 0) {
                        const ni = cur - w;
                        if (binary[ni] === 0) {
                            if (!visited[ni]) { visited[ni] = 1; stack[top++] = ni; }
                        } else if (!adjLabel) adjLabel = fgLabel[ni];
                    }
                    if (cy + 1 < h) {
                        const ni = cur + w;
                        if (binary[ni] === 0) {
                            if (!visited[ni]) { visited[ni] = 1; stack[top++] = ni; }
                        } else if (!adjLabel) adjLabel = fgLabel[ni];
                    }
                }
                if (!touchesBorder) {
                    const parentArea = adjLabel > 0 ? fgAreas[adjLabel] : totalFg;
                    const maxHole = Math.max(9, Math.round(0.015 * parentArea));
                    if (compLen <= maxHole) {
                        for (let k = 0; k < compLen; k++) binary[compBuf[k]] = 1;
                    }
                }
            }
        }
    }

    function despeckleAndSuppressLines(binary, w, h, minAreaOpt) {
        const n = w * h;
        // Pass 0: Suppress thin horizontal/vertical ruling/register divider lines
        // while preserving any cuneiform wedge body that crosses them (perp run >= 6px)
        const hLineThresh = Math.max(40, Math.round(w * 0.62));
        const maxRuleThick = Math.max(4, Math.round(h * 0.02));
        for (let y = 0; y < h; y++) {
            const rowOff = y * w;
            let rowFg = 0;
            for (let x = 0; x < w; x++) if (binary[rowOff + x]) rowFg++;
            if (rowFg >= hLineThresh) {
                for (let x = 0; x < w; x++) {
                    if (!binary[rowOff + x]) continue;
                    // Measure vertical run thickness at (x, y)
                    let up = 0, dn = 0;
                    while (y - up - 1 >= 0 && up <= maxRuleThick + 2 && binary[(y - up - 1) * w + x]) up++;
                    while (y + dn + 1 < h && dn <= maxRuleThick + 2 && binary[(y + dn + 1) * w + x]) dn++;
                    if (up + dn + 1 <= maxRuleThick) {
                        binary[rowOff + x] = 0;
                    }
                }
            }
        }
        const vLineThresh = Math.max(40, Math.round(h * 0.62));
        const maxVRuleThick = Math.max(4, Math.round(w * 0.02));
        for (let x = 0; x < w; x++) {
            let colFg = 0;
            for (let y = 0; y < h; y++) if (binary[y * w + x]) colFg++;
            if (colFg >= vLineThresh) {
                for (let y = 0; y < h; y++) {
                    if (!binary[y * w + x]) continue;
                    let lf = 0, rt = 0;
                    while (x - lf - 1 >= 0 && lf <= maxVRuleThick + 2 && binary[y * w + (x - lf - 1)]) lf++;
                    while (x + rt + 1 < w && rt <= maxVRuleThick + 2 && binary[y * w + (x + rt + 1)]) rt++;
                    if (lf + rt + 1 <= maxVRuleThick) {
                        binary[y * w + x] = 0;
                    }
                }
            }
        }

        const visited = new Uint8Array(n);
        const stack = new Int32Array(n);
        const compBuf = new Int32Array(n);
        const minArea = minAreaOpt !== undefined ? minAreaOpt : Math.max(4, Math.round(n * 0.00003));

        for (let i = 0; i < n; i++) {
            if (binary[i] && !visited[i]) {
                let top = 0, compLen = 0;
                let minX = w, maxX = 0, minY = h, maxY = 0;
                let borderHits = 0;
                stack[top++] = i;
                visited[i] = 1;
                while (top > 0) {
                    const cur = stack[--top];
                    compBuf[compLen++] = cur;
                    const cx = cur % w;
                    const cy = (cur - cx) / w;
                    if (cx === 0 || cx === w - 1 || cy === 0 || cy === h - 1) borderHits++;
                    if (cx < minX) minX = cx;
                    if (cx > maxX) maxX = cx;
                    if (cy < minY) minY = cy;
                    if (cy > maxY) maxY = cy;
                    for (let dy = -1; dy <= 1; dy++) {
                        const ny = cy + dy;
                        if (ny < 0 || ny >= h) continue;
                        for (let dx = -1; dx <= 1; dx++) {
                            if (dx === 0 && dy === 0) continue;
                            const nx = cx + dx;
                            if (nx < 0 || nx >= w) continue;
                            const ni = ny * w + nx;
                            if (binary[ni] && !visited[ni]) {
                                visited[ni] = 1;
                                stack[top++] = ni;
                            }
                        }
                    }
                }

                const bw = maxX - minX + 1;
                const bh = maxY - minY + 1;
                const maxSpan = Math.max(bw, bh);
                const minSpan = Math.min(bw, bh);
                const aspect = maxSpan / Math.max(1, minSpan);
                let remove = compLen < minArea;

                // Suppress outer dark photo border frames (table/shadow frame wrapping around a tablet)
                if (!remove && borderHits > Math.max(20, 0.22 * (2 * w + 2 * h)) &&
                    bw > 0.88 * w && bh > 0.88 * h && (compLen / (bw * bh)) < 0.55) {
                    remove = true;
                }

                // Suppress long thin register/ruling divider lines (both axis-aligned and tilted up to ±20°)
                if (!remove && ((maxSpan > Math.max(40, 0.35 * Math.max(w, h))) ||
                    ((w >= 250 || h >= 250) && maxSpan >= 22 && compLen <= Math.max(180, 0.0012 * n)))) {
                    const isHorizontal = bw >= bh;
                    if (maxSpan > Math.max(40, 0.35 * Math.max(w, h)) && aspect > 10 &&
                        ((isHorizontal && bw > 0.88 * w && bh < 0.05 * h) ||
                        (!isHorizontal && bh > 0.88 * h && bw < 0.05 * w))) {
                        remove = true;
                    } else {
                        // Compute oriented PCA major/minor span so tilted ruling lines (e.g. 12° on clay tablet) are caught
                        let sumX = 0, sumY = 0;
                        for (let k = 0; k < compLen; k++) {
                            const idx = compBuf[k];
                            sumX += idx % w;
                            sumY += (idx / w) | 0;
                        }
                        const mx = sumX / compLen, my = sumY / compLen;
                        let sxx = 0, syy = 0, sxy = 0;
                        for (let k = 0; k < compLen; k++) {
                            const idx = compBuf[k];
                            const dx = (idx % w) - mx;
                            const dy = ((idx / w) | 0) - my;
                            sxx += dx * dx;
                            syy += dy * dy;
                            sxy += dx * dy;
                        }
                        const tr = (sxx + syy) / compLen;
                        const det = (sxx * syy - sxy * sxy) / (compLen * compLen);
                        const disc = Math.sqrt(Math.max(0, tr * tr * 0.25 - det));
                        const l1 = Math.max(1, tr * 0.5 + disc);
                        const l2 = Math.max(0.25, tr * 0.5 - disc);
                        const orientedAspect = Math.sqrt(l1 / l2);
                        const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
                        const ux = Math.cos(ang), uy = Math.sin(ang);

                        const isLongLine = maxSpan > Math.max(40, 0.35 * Math.max(w, h));
                        if (!isLongLine) {
                            // Short broken ruling-line fragment on tablet/paper photos (uniform 2-3px strip, no wedge head)
                            if (orientedAspect > 7.5 && (compLen / Math.max(1, maxSpan)) <= 3.2) {
                                remove = true;
                            }
                        } else if (orientedAspect > 12) {
                            let minP = Infinity, maxP = -Infinity;
                            for (let k = 0; k < compLen; k++) {
                                const idx = compBuf[k];
                                const p = ((idx % w) - mx) * ux + (((idx / w) | 0) - my) * uy;
                                if (p < minP) minP = p;
                                if (p > maxP) maxP = p;
                            }
                            const majLen = Math.max(1, maxP - minP);
                            const avgThick = compLen / majLen;
                            const maxAllowedThick = Math.max(5.5, 0.016 * Math.max(w, h));
                            if (avgThick <= maxAllowedThick) {
                                const bins = 12;
                                const binArea = new Int32Array(bins);
                                for (let k = 0; k < compLen; k++) {
                                    const idx = compBuf[k];
                                    const p = ((idx % w) - mx) * ux + (((idx / w) | 0) - my) * uy - minP;
                                    const b = Math.min(bins - 1, Math.floor((p * bins) / majLen));
                                    binArea[b]++;
                                }
                                let minB = Infinity, maxB = 0;
                                for (let b = 0; b < bins; b++) {
                                    if (binArea[b] < minB) minB = binArea[b];
                                    if (binArea[b] > maxB) maxB = binArea[b];
                                }
                                // True wedge has a distinct head (maxB >> minB); ruling line is uniform
                                if (maxB / Math.max(1, minB) < 2.4) {
                                    remove = true;
                                }
                            }
                        }
                    }
                }

                if (remove) {
                    for (let k = 0; k < compLen; k++) binary[compBuf[k]] = 0;
                }
            }
        }
    }

    // O(W*H) separable sliding max or min filter using monotonic deque
    function slidingExtremum2D(src, w, h, radius, isMax) {
        const tmp = new Float32Array(w * h);
        const dst = new Float32Array(w * h);
        const dqIdx = new Int32Array(Math.max(w, h) + 2);
        const r = Math.max(1, radius);

        // Horizontal pass
        for (let y = 0; y < h; y++) {
            const row = y * w;
            let head = 0, tail = 0;
            for (let x = 0; x < w + r; x++) {
                if (x < w) {
                    const v = src[row + x];
                    while (tail > head) {
                        const backV = src[row + dqIdx[tail - 1]];
                        if (isMax ? (backV <= v) : (backV >= v)) tail--;
                        else break;
                    }
                    dqIdx[tail++] = x;
                }
                const outX = x - r;
                if (outX >= 0) {
                    while (head < tail && dqIdx[head] < outX - r) head++;
                    tmp[row + outX] = src[row + dqIdx[head]];
                }
            }
        }

        // Vertical pass
        for (let x = 0; x < w; x++) {
            let head = 0, tail = 0;
            for (let y = 0; y < h + r; y++) {
                if (y < h) {
                    const v = tmp[y * w + x];
                    while (tail > head) {
                        const backV = tmp[dqIdx[tail - 1] * w + x];
                        if (isMax ? (backV <= v) : (backV >= v)) tail--;
                        else break;
                    }
                    dqIdx[tail++] = y;
                }
                const outY = y - r;
                if (outY >= 0) {
                    while (head < tail && dqIdx[head] < outY - r) head++;
                    dst[outY * w + x] = tmp[dqIdx[head] * w + x];
                }
            }
        }
        return dst;
    }

    function boxBlurFloat(src, w, h, radius) {
        const { I, stride } = buildIntegralImages(src, w, h);
        const dst = new Float32Array(w * h);
        for (let y = 0; y < h; y++) {
            const y0 = Math.max(0, y - radius);
            const y1 = Math.min(h - 1, y + radius) + 1;
            const r0 = y0 * stride, r1 = y1 * stride;
            const outRow = y * w;
            for (let x = 0; x < w; x++) {
                const x0 = Math.max(0, x - radius);
                const x1 = Math.min(w - 1, x + radius) + 1;
                const n = (x1 - x0) * (y1 - y0);
                dst[outRow + x] = (I[r1 + x1] - I[r0 + x1] - I[r1 + x0] + I[r0 + x0]) / n;
            }
        }
        return dst;
    }

    function computeOtsu(vals) {
        const hist = new Int32Array(256);
        const n = vals.length;
        for (let i = 0; i < n; i++) hist[clamp(Math.round(vals[i]), 0, 255)]++;
        let sum = 0;
        for (let t = 0; t < 256; t++) sum += t * hist[t];
        let sumB = 0, wB = 0, maxVar = -1, bestT = 128;
        let bestMu0 = 0, bestMu1 = 255;
        for (let t = 0; t < 256; t++) {
            wB += hist[t];
            if (wB === 0) continue;
            const wF = n - wB;
            if (wF === 0) break;
            sumB += t * hist[t];
            const mB = sumB / wB;
            const mF = (sum - sumB) / wF;
            const between = wB * wF * (mB - mF) * (mB - mF);
            if (between > maxVar) {
                maxVar = between;
                bestT = t;
                bestMu0 = mB;
                bestMu1 = mF;
            }
        }
        return { threshold: bestT, mu0: bestMu0, mu1: bestMu1, separation: bestMu1 - bestMu0 };
    }

    function preprocessImage(rgbaUint8, width, height, opts) {
        const options = opts || {};
        const maxDim = options.maxDim || 960;
        const sensitivity = clamp(options.sensitivity !== undefined ? options.sensitivity : 0.84, 0.65, 0.98);
        const manualInvert = Boolean(options.invert);

        const { lum, width: w, height: h } = toLuminanceAndResize(rgbaUint8, width, height, maxDim);
        const n = w * h;

        // Morphological closing (max then min) & opening (min then max) track local paper/clay surface
        // without pulling dark corners/shadows into foreground or hollowing out wide wedge heads
        const rEnv = Math.max(18, Math.round(0.052 * Math.max(w, h)));
        const rSmooth = Math.max(5, Math.round(rEnv * 0.35));
        const bgClose = boxBlurFloat(slidingExtremum2D(slidingExtremum2D(lum, w, h, rEnv, true), w, h, rEnv, false), w, h, rSmooth);
        const bgOpen = boxBlurFloat(slidingExtremum2D(slidingExtremum2D(lum, w, h, rEnv, false), w, h, rEnv, true), w, h, rSmooth);

        // Large-scale integral Sauvola stats as low-contrast fallback
        const { I, I2, stride } = buildIntegralImages(lum, w, h);
        const bgRadius = Math.max(24, Math.round(0.18 * Math.max(w, h)));
        const mArr = new Float32Array(n);
        const sArr = new Float32Array(n);
        const stepSample = Math.max(1, Math.floor(Math.min(w, h) / 48));
        const stdSamples = [];
        for (let y = 0; y < h; y++) {
            const rowOff = y * w;
            for (let x = 0; x < w; x++) {
                const st = boxStatsAt(I, I2, stride, w, h, x, y, bgRadius);
                mArr[rowOff + x] = st.mean;
                sArr[rowOff + x] = st.std;
                if ((x % stepSample === 0) && (y % stepSample === 0)) stdSamples.push(st.std);
            }
        }
        stdSamples.sort((a, b) => a - b);
        const p95Std = stdSamples.length ? stdSamples[Math.floor(stdSamples.length * 0.95)] : 40;
        const rDyn = Math.max(28, p95Std * 1.15);
        const kSauv = clamp((0.99 - sensitivity) * 1.25, 0.05, 0.45);

        // Illumination-normalized maps for dark-on-light and light-on-dark
        const normDark = new Float32Array(n);
        const normLight = new Float32Array(n);
        for (let i = 0; i < n; i++) {
            normDark[i] = clamp(255 * lum[i] / Math.max(14, bgClose[i]), 0, 255);
            const diffL = Math.max(0, lum[i] - bgOpen[i]);
            normLight[i] = clamp(255 - 255 * diffL / Math.max(24, 255 - bgOpen[i]), 0, 255);
        }

        const otsuDark = computeOtsu(normDark);
        const otsuLight = computeOtsu(normLight);

        const sensShift = (sensitivity - 0.84) * 150;
        const darkCut = otsuDark.separation >= 50
            ? clamp(otsuDark.threshold + sensShift, 85, 200)
            : clamp(135 + sensShift, 95, 210);
        const lightCut = otsuLight.separation >= 50
            ? clamp(otsuLight.threshold + sensShift, 85, 200)
            : clamp(135 + sensShift, 95, 210);
        const minContrast = Math.max(12, Math.round((1 - sensitivity) * 90));

        const maskDark = new Uint8Array(n);
        const maskLight = new Uint8Array(n);

        // Border vs interior polarity statistics (outer 6% border)
        const bxMargin = Math.max(1, Math.round(0.06 * w));
        const byMargin = Math.max(1, Math.round(0.06 * h));
        let borderSum = 0, borderCnt = 0, borderDarkPix = 0;
        let interiorSum = 0, interiorCnt = 0, interiorDarkPix = 0;
        let interiorMaskDark = 0, interiorMaskLight = 0;

        for (let y = 0; y < h; y++) {
            const rowOff = y * w;
            const inY = (y >= byMargin && y < h - byMargin);
            for (let x = 0; x < w; x++) {
                const idx = rowOff + x;
                const val = lum[idx];
                const m = mArr[idx];
                const s = sArr[idx];

                const tDarkSauv = m * (1 + kSauv * (s / rDyn - 1));
                const contrastDark = bgClose[idx] - val;
                const isDarkFg = (normDark[idx] < darkCut && contrastDark >= minContrast) ||
                    (otsuDark.separation < 50 && val < tDarkSauv && val < m - 10);
                if (isDarkFg) maskDark[idx] = 1;

                const contrastLight = val - bgOpen[idx];
                const tLightSauv = m + Math.max(10, (255 - m) * kSauv * (1 - Math.min(1, s / rDyn)));
                const isLightFg = (normLight[idx] < lightCut && contrastLight >= minContrast) ||
                    (otsuLight.separation < 50 && val > tLightSauv && val > m + 10);
                if (isLightFg) maskLight[idx] = 1;

                const inInterior = inY && (x >= bxMargin && x < w - bxMargin);
                if (inInterior) {
                    interiorSum += val;
                    interiorCnt++;
                    if (val < 115) interiorDarkPix++;
                    if (isDarkFg) interiorMaskDark++;
                    if (isLightFg) interiorMaskLight++;
                } else {
                    borderSum += val;
                    borderCnt++;
                    if (val < 115) borderDarkPix++;
                }
            }
        }

        const borderMean = borderCnt > 0 ? borderSum / borderCnt : 255;
        const interiorMean = interiorCnt > 0 ? interiorSum / interiorCnt : 255;
        const borderDarkFrac = borderCnt > 0 ? borderDarkPix / borderCnt : 0;
        const interiorDarkFrac = interiorCnt > 0 ? interiorDarkPix / interiorCnt : 0;
        const intDarkFgRatio = interiorCnt > 0 ? interiorMaskDark / interiorCnt : 0;
        const intLightFgRatio = interiorCnt > 0 ? interiorMaskLight / interiorCnt : 0;

        // Auto polarity: light-on-dark when interior background is genuinely dark
        // and light strokes form sparse foreground; never mis-invert dark-bordered clay photos
        let autoInverted = false;
        if (borderDarkFrac > 0.62 && interiorDarkFrac > 0.58 &&
            intLightFgRatio > 0.004 && intLightFgRatio < 0.45 &&
            (borderMean < 115 && interiorMean < 135)) {
            autoInverted = true;
        } else if (intDarkFgRatio > 0.55 && intLightFgRatio > 0.004 && intLightFgRatio < 0.45) {
            autoInverted = true;
        }

        const useLight = autoInverted !== manualInvert;
        const binary = useLight ? maskLight : maskDark;

        fillSmallEnclosedHoles(binary, w, h);
        despeckleAndSuppressLines(binary, w, h, options.minArea);

        return {
            binary,
            width: w,
            height: h,
            inverted: useLight
        };
    }

    // -------------------------------------------------------------------------
    // 2. Global Skew Estimation & Gap-Aware Multi-Sign Line Segmentation
    // -------------------------------------------------------------------------

    function estimateGlobalSkewRad(binary, w, h) {
        const coords = [];
        for (let y = 0; y < h; y++) {
            const row = y * w;
            for (let x = 0; x < w; x++) {
                if (binary[row + x]) coords.push(x, y);
            }
        }
        const totalPts = coords.length >> 1;
        if (totalPts < 20) return 0;

        const step = Math.max(1, Math.floor(totalPts / 6000));
        const cx = w * 0.5;
        const cy = h * 0.5;
        const diag = Math.ceil(Math.hypot(w, h));
        const binSize = Math.max(2, Math.round(Math.max(w, h) / 180));
        const numBins = Math.ceil((diag * 2) / binSize) + 4;
        const hist = new Int32Array(numBins);

        function scoreAngle(rad) {
            const sinT = Math.sin(rad);
            const cosT = Math.cos(rad);
            hist.fill(0);
            for (let i = 0; i < totalPts; i += step) {
                const px = coords[i * 2] - cx;
                const py = coords[i * 2 + 1] - cy;
                const v = -px * sinT + py * cosT + diag;
                const b = clamp(Math.floor(v / binSize), 0, numBins - 1);
                hist[b]++;
            }
            let energy = 0;
            for (let b = 0; b < numBins; b++) {
                const c = hist[b];
                if (c > 0) energy += c * c;
            }
            return energy;
        }

        const score0 = scoreAngle(0);
        let bestRad = 0;
        let bestScore = score0;
        const maxDeg = 15;
        for (let deg = -maxDeg; deg <= maxDeg; deg += 1) {
            if (deg === 0) continue;
            const rad = deg * Math.PI / 180;
            const sc = scoreAngle(rad);
            if (sc > bestScore) {
                bestScore = sc;
                bestRad = rad;
            }
        }

        // Only adopt non-zero global skew if projection concentration genuinely improves
        if (bestScore <= score0 * 1.08) return 0;

        // Fine search around bestRad ± 1°
        const baseDeg = bestRad * 180 / Math.PI;
        for (let d = -1.0; d <= 1.0; d += 0.25) {
            const rad = clamp(baseDeg + d, -maxDeg, maxDeg) * Math.PI / 180;
            const sc = scoreAngle(rad);
            if (sc > bestScore) {
                bestScore = sc;
                bestRad = rad;
            }
        }
        return bestRad;
    }

    function segmentSigns(binary, width, height, opts) {
        const options = opts || {};
        const n = width * height;
        const compLabel = new Int32Array(n);
        const stack = new Int32Array(n);
        const minCompArea = options.minArea !== undefined ? options.minArea : Math.max(4, Math.round(n * 0.00003));

        const rawComps = [];
        for (let i = 0; i < n; i++) {
            if (binary[i] && compLabel[i] === 0) {
                const labelId = rawComps.length + 1;
                let top = 0, area = 0;
                let minX = width, maxX = 0, minY = height, maxY = 0;
                let sumX = 0, sumY = 0;
                stack[top++] = i;
                compLabel[i] = labelId;
                while (top > 0) {
                    const cur = stack[--top];
                    const cx = cur % width;
                    const cy = (cur - cx) / width;
                    area++;
                    sumX += cx;
                    sumY += cy;
                    if (cx < minX) minX = cx;
                    if (cx > maxX) maxX = cx;
                    if (cy < minY) minY = cy;
                    if (cy > maxY) maxY = cy;
                    for (let dy = -1; dy <= 1; dy++) {
                        const ny = cy + dy;
                        if (ny < 0 || ny >= height) continue;
                        for (let dx = -1; dx <= 1; dx++) {
                            if (dx === 0 && dy === 0) continue;
                            const nx = cx + dx;
                            if (nx < 0 || nx >= width) continue;
                            const ni = ny * width + nx;
                            if (binary[ni] && compLabel[ni] === 0) {
                                compLabel[ni] = labelId;
                                stack[top++] = ni;
                            }
                        }
                    }
                }
                if (area >= minCompArea) {
                    rawComps.push({
                        labelId,
                        minX, minY, maxX, maxY,
                        w: maxX - minX + 1,
                        h: maxY - minY + 1,
                        area,
                        cx: sumX / area,
                        cy: sumY / area,
                        uMin: Infinity, uMax: -Infinity,
                        vMin: Infinity, vMax: -Infinity
                    });
                }
            }
        }

        if (rawComps.length === 0) {
            return [];
        }

        // Estimate global skew before line grouping (essential for tilted 10°-15° multi-sign lines)
        const globalSkewRad = rawComps.length > 1 ? estimateGlobalSkewRad(binary, width, height) : 0;
        const sinT = Math.sin(globalSkewRad);
        const cosT = Math.cos(globalSkewRad);
        const imgCx = width * 0.5;
        const imgCy = height * 0.5;

        // Map labelId -> rawComps index so exact pixel-wise rotated (u, v) bounds avoid bbox corner bloat
        const labelToComp = new Int32Array(rawComps.length + 2);
        labelToComp.fill(-1);
        for (let ci = 0; ci < rawComps.length; ci++) {
            labelToComp[rawComps[ci].labelId] = ci;
        }
        for (let y = 0; y < height; y++) {
            const py = y - imgCy;
            const rowOff = y * width;
            for (let x = 0; x < width; x++) {
                const lbl = compLabel[rowOff + x];
                if (lbl === 0) continue;
                const ci = labelToComp[lbl];
                if (ci < 0) continue;
                const rc = rawComps[ci];
                const px = x - imgCx;
                const u = px * cosT + py * sinT;
                const v = -px * sinT + py * cosT;
                if (u < rc.uMin) rc.uMin = u;
                if (u > rc.uMax) rc.uMax = u;
                if (v < rc.vMin) rc.vMin = v;
                if (v > rc.vMax) rc.vMax = v;
            }
        }

        const comps = rawComps.map(c => {
            const cu = (c.cx - imgCx) * cosT + (c.cy - imgCy) * sinT;
            const cv = -(c.cx - imgCx) * sinT + (c.cy - imgCy) * cosT;
            return {
                ...c,
                uW: Math.max(1, c.uMax - c.uMin),
                vH: Math.max(1, c.vMax - c.vMin),
                cu, cv
            };
        });

        // Cluster components into horizontal lines in skew-aligned (u, v) coordinates
        const heights = comps.map(c => c.vH).sort((a, b) => a - b);
        const refH = Math.max(12, heights[Math.floor(heights.length * 0.7)]);

        comps.sort((a, b) => a.cv - b.cv);
        const lines = [];
        for (const c of comps) {
            let bestLine = null;
            let bestDist = Infinity;
            for (const line of lines) {
                const overlap = Math.min(line.vMax, c.vMax) - Math.max(line.vMin, c.vMin);
                const lineSpan = Math.max(refH, line.vMax - line.vMin);
                const minSpan = Math.min(lineSpan, c.vH);
                const vDist = Math.abs(c.cv - line.cvMean);
                if (overlap >= -0.15 * lineSpan && (overlap > 0.25 * minSpan || vDist <= 0.45 * lineSpan)) {
                    if (vDist < bestDist) {
                        bestDist = vDist;
                        bestLine = line;
                    }
                }
            }
            if (bestLine) {
                bestLine.items.push(c);
                bestLine.vMin = Math.min(bestLine.vMin, c.vMin);
                bestLine.vMax = Math.max(bestLine.vMax, c.vMax);
                bestLine.cvSum += c.cv;
                bestLine.cvMean = bestLine.cvSum / bestLine.items.length;
            } else {
                lines.push({
                    items: [c],
                    vMin: c.vMin,
                    vMax: c.vMax,
                    cvSum: c.cv,
                    cvMean: c.cv
                });
            }
        }

        lines.sort((a, b) => a.vMin - b.vMin);

        // Within each line, merge wedges belonging to the same sign
        const finalBoxes = [];
        lines.forEach((line, lineIdx) => {
            const items = line.items.slice().sort((a, b) => a.uMin - b.uMin);
            const itemHs = items.map(it => it.vH).sort((a, b) => a - b);
            const compH = Math.max(14, itemHs[Math.floor(itemHs.length * 0.75)] || refH);
            const lineH = Math.max(14, Math.min(line.vMax - line.vMin, compH * 1.35));

            // Inspect positive gaps in this line to separate intra-sign vs inter-sign spacing
            const gaps = [];
            let runMaxU = items[0].uMax;
            for (let i = 1; i < items.length; i++) {
                const g = items[i].uMin - runMaxU;
                if (g > 0) gaps.push(g);
                if (items[i].uMax > runMaxU) runMaxU = items[i].uMax;
            }

            let gapThresh = clamp(0.18 * compH, 5, 0.24 * compH);
            if (gaps.length >= 2) {
                const sortedGaps = gaps.slice().sort((a, b) => a - b);
                const maxGap = sortedGaps[sortedGaps.length - 1];
                const minGap = sortedGaps[0];
                if (maxGap > 0.24 * compH && minGap < 0.20 * compH && maxGap > minGap * 1.75) {
                    // Find largest jump between intra-sign (<= 0.24*compH) and inter-sign gaps
                    let bestJump = 0, bestMid = gapThresh;
                    for (let gi = 0; gi < sortedGaps.length - 1; gi++) {
                        const jump = sortedGaps[gi + 1] - sortedGaps[gi];
                        const mid = (sortedGaps[gi] + sortedGaps[gi + 1]) * 0.5;
                        if (jump > bestJump && mid >= 0.08 * compH && mid <= 0.25 * compH) {
                            bestJump = jump;
                            bestMid = mid;
                        }
                    }
                    if (bestJump > 0.05 * compH) gapThresh = bestMid;
                }
            }

            // Single-sign tight-crop heuristic: if single line & compact total width <= 1.9 * lineH
            const totalLineU = items[items.length - 1].uMax - items[0].uMin;
            const singleSignCrop = lines.length === 1 && totalLineU <= 1.9 * lineH &&
                (gaps.length === 0 || Math.max.apply(null, gaps) <= 0.42 * lineH);
            if (singleSignCrop) gapThresh = Math.max(gapThresh, 0.45 * lineH);

            const groups = [];
            let cur = {
                minX: items[0].minX, minY: items[0].minY,
                maxX: items[0].maxX, maxY: items[0].maxY,
                uMin: items[0].uMin, uMax: items[0].uMax,
                area: items[0].area
            };
            for (let i = 1; i < items.length; i++) {
                const it = items[i];
                const gap = it.uMin - cur.uMax;
                const mergedU = Math.max(cur.uMax, it.uMax) - cur.uMin;
                const allowMerge = (gap <= 0) ||
                    (gap <= gapThresh && (mergedU <= 2.35 * lineH || gap <= 0.14 * lineH));

                if (allowMerge) {
                    cur.minX = Math.min(cur.minX, it.minX);
                    cur.minY = Math.min(cur.minY, it.minY);
                    cur.maxX = Math.max(cur.maxX, it.maxX);
                    cur.maxY = Math.max(cur.maxY, it.maxY);
                    cur.uMin = Math.min(cur.uMin, it.uMin);
                    cur.uMax = Math.max(cur.uMax, it.uMax);
                    cur.area += it.area;
                } else {
                    groups.push(cur);
                    cur = {
                        minX: it.minX, minY: it.minY,
                        maxX: it.maxX, maxY: it.maxY,
                        uMin: it.uMin, uMax: it.uMax,
                        area: it.area
                    };
                }
            }
            groups.push(cur);

            for (const g of groups) {
                finalBoxes.push({
                    minX: g.minX,
                    minY: g.minY,
                    maxX: g.maxX,
                    maxY: g.maxY,
                    w: g.maxX - g.minX + 1,
                    h: g.maxY - g.minY + 1,
                    lineIdx,
                    area: g.area
                });
            }
        });

        return finalBoxes;
    }

    // -------------------------------------------------------------------------
    // 3. Per-ROI Fine Deskew (±15°)
    // -------------------------------------------------------------------------

    function deskewROI(binary, width, height, box) {
        const minX = clamp(Math.floor(box.minX), 0, width - 1);
        const minY = clamp(Math.floor(box.minY), 0, height - 1);
        const maxX = clamp(Math.ceil(box.maxX), minX, width - 1);
        const maxY = clamp(Math.ceil(box.maxY), minY, height - 1);
        const rw = maxX - minX + 1;
        const rh = maxY - minY + 1;

        const roi = new Uint8Array(rw * rh);
        const pts = [];
        for (let y = 0; y < rh; y++) {
            const srcRow = (minY + y) * width + minX;
            const dstRow = y * rw;
            for (let x = 0; x < rw; x++) {
                const v = binary[srcRow + x] ? 1 : 0;
                roi[dstRow + x] = v;
                if (v) pts.push(x, y);
            }
        }

        const totalPts = pts.length >> 1;
        if (totalPts < 16) {
            return { binary: roi, w: rw, h: rh, skewRad: 0 };
        }

        const step = Math.max(1, Math.floor(totalPts / 3000));
        const cx = (rw - 1) * 0.5;
        const cy = (rh - 1) * 0.5;
        const diag = Math.ceil(Math.hypot(rw, rh));
        const binSize = Math.max(1, Math.round(Math.max(rw, rh) / 64));
        const numBins = Math.ceil((diag * 2) / binSize) + 4;
        const histX = new Int32Array(numBins);
        const histY = new Int32Array(numBins);

        function evalAngle(rad) {
            const s = Math.sin(rad);
            const c = Math.cos(rad);
            histX.fill(0);
            histY.fill(0);
            for (let i = 0; i < totalPts; i += step) {
                const px = pts[i * 2] - cx;
                const py = pts[i * 2 + 1] - cy;
                const u = px * c + py * s + diag;
                const v = -px * s + py * c + diag;
                histX[clamp(Math.floor(u / binSize), 0, numBins - 1)]++;
                histY[clamp(Math.floor(v / binSize), 0, numBins - 1)]++;
            }
            let e = 0;
            for (let b = 0; b < numBins; b++) {
                const hx = histX[b], hy = histY[b];
                if (hx > 0) e += hx * hx;
                if (hy > 0) e += hy * hy;
            }
            return e;
        }

        const s0 = evalAngle(0);
        let bestRad = 0;
        let bestScore = s0;
        for (let deg = -15; deg <= 15; deg += 1.5) {
            if (deg === 0) continue;
            const rad = deg * Math.PI / 180;
            const sc = evalAngle(rad);
            if (sc > bestScore) {
                bestScore = sc;
                bestRad = rad;
            }
        }

        const neededGain = Math.abs(bestRad) >= (4.5 * Math.PI / 180) ? 1.045 : 1.11;
        if (bestScore <= s0 * neededGain || Math.abs(bestRad) < 0.03) {
            // Fallback: modulo-90° boundary gradient orientation histogram (catches tilted square/dense signs)
            const gBins = new Float32Array(31); // -15° .. +15°
            let totalW = 0;
            for (let y = 1; y < rh - 1; y++) {
                const r = y * rw;
                for (let x = 1; x < rw - 1; x++) {
                    const gx = (roi[r + x + 1] - roi[r + x - 1]) * 2 +
                        (roi[r - rw + x + 1] - roi[r - rw + x - 1]) +
                        (roi[r + rw + x + 1] - roi[r + rw + x - 1]);
                    const gy = (roi[r + rw + x] - roi[r - rw + x]) * 2 +
                        (roi[r + rw + x - 1] - roi[r - rw + x - 1]) +
                        (roi[r + rw + x + 1] - roi[r - rw + x + 1]);
                    const mag = Math.hypot(gx, gy);
                    if (mag < 1.5) continue;
                    // Edge tangent angle modulo 90° mapped to [-45°, +45°]
                    let deg = Math.atan2(gx, -gy) * 180 / Math.PI;
                    while (deg > 45) deg -= 90;
                    while (deg <= -45) deg += 90;
                    totalW += mag;
                    if (deg >= -15 && deg <= 15) {
                        const bi = clamp(Math.round(deg + 15), 0, 30);
                        gBins[bi] += mag;
                    }
                }
            }
            let pkIdx = 15, pkVal = 0;
            for (let b = 0; b <= 30; b++) {
                const sm = gBins[b] + (b > 0 ? gBins[b - 1] * 0.6 : 0) + (b < 30 ? gBins[b + 1] * 0.6 : 0);
                if (sm > pkVal) { pkVal = sm; pkIdx = b; }
            }
            const zeroVal = gBins[15] + gBins[14] * 0.6 + gBins[16] * 0.6;
            const pkDeg = pkIdx - 15;
            if (totalW > 20 && Math.abs(pkDeg) >= 3.5 && pkVal > zeroVal * 1.45 && pkVal > totalW * 0.22) {
                // Verify polarity: atan2(gx, -gy) gives edge tangent; clockwise tilt +12° has tangent +12°
                bestRad = pkDeg * Math.PI / 180;
            } else {
                return { binary: roi, w: rw, h: rh, skewRad: 0 };
            }
        } else {
            // Fine search ±1.5°
            const baseDeg = bestRad * 180 / Math.PI;
            for (let d = -1.5; d <= 1.5; d += 0.3) {
                const rad = clamp(baseDeg + d, -15, 15) * Math.PI / 180;
                const sc = evalAngle(rad);
                if (sc > bestScore) {
                    bestScore = sc;
                    bestRad = rad;
                }
            }
        }

        // Rotate ROI by -bestRad into tight bounding box
        const cosR = Math.cos(bestRad);
        const sinR = Math.sin(bestRad);
        const outW = Math.ceil(Math.abs(rw * cosR) + Math.abs(rh * sinR)) + 4;
        const outH = Math.ceil(Math.abs(rw * sinR) + Math.abs(rh * cosR)) + 4;
        const ocx = (outW - 1) * 0.5;
        const ocy = (outH - 1) * 0.5;

        const rot = new Uint8Array(outW * outH);
        let tMinX = outW, tMaxX = 0, tMinY = outH, tMaxY = 0;
        for (let y = 0; y < outH; y++) {
            const dy = y - ocy;
            for (let x = 0; x < outW; x++) {
                const dx = x - ocx;
                // Inverse map: rotate back by +bestRad
                const sx = Math.round(dx * cosR - dy * sinR + cx);
                const sy = Math.round(dx * sinR + dy * cosR + cy);
                if (sx >= 0 && sx < rw && sy >= 0 && sy < rh && roi[sy * rw + sx]) {
                    rot[y * outW + x] = 1;
                    if (x < tMinX) tMinX = x;
                    if (x > tMaxX) tMaxX = x;
                    if (y < tMinY) tMinY = y;
                    if (y > tMaxY) tMaxY = y;
                }
            }
        }

        if (tMaxX < tMinX) {
            return { binary: roi, w: rw, h: rh, skewRad: 0 };
        }
        const cw = tMaxX - tMinX + 1;
        const ch = tMaxY - tMinY + 1;
        const cropped = new Uint8Array(cw * ch);
        for (let y = 0; y < ch; y++) {
            const srcRow = (tMinY + y) * outW + tMinX;
            const dstRow = y * cw;
            for (let x = 0; x < cw; x++) cropped[dstRow + x] = rot[srcRow + x];
        }
        return { binary: cropped, w: cw, h: ch, skewRad: bestRad };
    }

    // -------------------------------------------------------------------------
    // 4. Normalized 96x96 Raster Wedge Extraction & 4-Class Counting
    // -------------------------------------------------------------------------

    function normalizeBinaryToSquare(binary, w, h, size, pad, aspectScaleX) {
        let minX = w, maxX = -1, minY = h, maxY = -1;
        for (let y = 0; y < h; y++) {
            const row = y * w;
            for (let x = 0; x < w; x++) {
                if (binary[row + x]) {
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    if (y < minY) minY = y;
                    if (y > maxY) maxY = y;
                }
            }
        }
        if (maxX < minX) return null;

        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        const ax = aspectScaleX || 1;
        const effW = bw * ax;
        const inner = size - pad * 2;
        const scale = Math.min(inner / effW, inner / bh);
        const scaleX = scale * ax;
        const scaleY = scale;
        const drawW = Math.max(1, bw * scaleX);
        const drawH = Math.max(1, bh * scaleY);
        let offX = (size - drawW) * 0.5;
        let offY = (size - drawH) * 0.5;
        if (Math.abs(scaleX - 1) < 0.12 && Math.abs(scaleY - 1) < 0.12) {
            offX = Math.round(offX);
            offY = Math.round(offY);
        }

        const out = new Uint8Array(size * size);
        // Handle both downscaling (area sampling) and upscaling (bilinear)
        if (scaleX < 1 || scaleY < 1) {
            const invSX = 1 / scaleX;
            const invSY = 1 / scaleY;
            for (let y = 0; y < size; y++) {
                const sy0 = minY + (y - offY) * invSY;
                const sy1 = minY + (y + 1 - offY) * invSY;
                const iy0 = Math.max(minY, Math.floor(sy0));
                const iy1 = Math.min(maxY, Math.floor(sy1 - 1e-6));
                if (iy1 < minY || iy0 > maxY) continue;
                for (let x = 0; x < size; x++) {
                    const sx0 = minX + (x - offX) * invSX;
                    const sx1 = minX + (x + 1 - offX) * invSX;
                    const ix0 = Math.max(minX, Math.floor(sx0));
                    const ix1 = Math.min(maxX, Math.floor(sx1 - 1e-6));
                    if (ix1 < minX || ix0 > maxX) continue;
                    let hits = 0, cnt = 0;
                    for (let sy = iy0; sy <= iy1; sy++) {
                        const row = sy * w;
                        for (let sx = ix0; sx <= ix1; sx++) {
                            if (binary[row + sx]) hits++;
                            cnt++;
                        }
                    }
                    if (cnt > 0 && hits / cnt >= 0.45) out[y * size + x] = 1;
                }
            }
        } else {
            for (let y = 0; y < size; y++) {
                const fy = (y + 0.5 - offY) / scaleY - 0.5 + minY;
                const iy0 = Math.floor(fy);
                const dy = fy - iy0;
                if (iy0 < minY - 1 || iy0 > maxY) continue;
                for (let x = 0; x < size; x++) {
                    const fx = (x + 0.5 - offX) / scaleX - 0.5 + minX;
                    const ix0 = Math.floor(fx);
                    const dx = fx - ix0;
                    if (ix0 < minX - 1 || ix0 > maxX) continue;
                    const sample = (sx, sy) => (sx >= minX && sx <= maxX && sy >= minY && sy <= maxY && binary[sy * w + sx]) ? 1 : 0;
                    const v00 = sample(ix0, iy0);
                    const v10 = sample(ix0 + 1, iy0);
                    const v01 = sample(ix0, iy0 + 1);
                    const v11 = sample(ix0 + 1, iy0 + 1);
                    const val = (v00 * (1 - dx) + v10 * dx) * (1 - dy) + (v01 * (1 - dx) + v11 * dx) * dy;
                    if (val >= (scale < 1.35 ? 0.50 : 0.42)) out[y * size + x] = 1;
                }
            }
        }

        return {
            grid: out,
            size,
            minX, maxX, minY, maxY, bw, bh,
            offX, offY, drawW, drawH, scale
        };
    }

    // Exact 2-pass squared Euclidean Distance Transform (Felzenszwalb & Huttenlocher)
    function edt1d(f, n, v, z, d) {
        const INF = 1e9;
        let k = 0;
        v[0] = 0;
        z[0] = -INF;
        z[1] = INF;
        for (let q = 1; q < n; q++) {
            let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
            while (s <= z[k]) {
                k--;
                s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
            }
            k++;
            v[k] = q;
            z[k] = s;
            z[k + 1] = INF;
        }
        k = 0;
        for (let q = 0; q < n; q++) {
            while (z[k + 1] < q) k++;
            const dx = q - v[k];
            d[q] = dx * dx + f[v[k]];
        }
    }

    function computeDistanceTransform(grid, w, h) {
        const INF = 1e7;
        const n = w * h;
        const dt = new Float32Array(n);
        const f = new Float32Array(Math.max(w, h));
        const d = new Float32Array(Math.max(w, h));
        const v = new Int32Array(Math.max(w, h));
        const z = new Float32Array(Math.max(w, h) + 1);

        for (let x = 0; x < w; x++) {
            for (let y = 0; y < h; y++) {
                f[y] = grid[y * w + x] ? INF : 0;
            }
            edt1d(f, h, v, z, d);
            for (let y = 0; y < h; y++) dt[y * w + x] = d[y];
        }
        for (let y = 0; y < h; y++) {
            const row = y * w;
            for (let x = 0; x < w; x++) f[x] = dt[row + x];
            edt1d(f, w, v, z, d);
            for (let x = 0; x < w; x++) {
                dt[row + x] = grid[row + x] ? Math.sqrt(d[x]) : 0;
            }
        }
        return dt;
    }

    // Zhang-Suen thinning on binary grid (returns new Uint8Array)
    function zhangSuenSkeleton(grid, w, h) {
        const skel = new Uint8Array(grid);
        const toDel = new Int32Array(w * h);
        let changed = true;
        let iter = 0;

        while (changed && iter < 40) {
            changed = false;
            iter++;
            for (let step = 0; step < 2; step++) {
                let delLen = 0;
                for (let y = 1; y < h - 1; y++) {
                    const row = y * w;
                    for (let x = 1; x < w - 1; x++) {
                        const idx = row + x;
                        if (!skel[idx]) continue;
                        const p2 = skel[idx - w];
                        const p3 = skel[idx - w + 1];
                        const p4 = skel[idx + 1];
                        const p5 = skel[idx + w + 1];
                        const p6 = skel[idx + w];
                        const p7 = skel[idx + w - 1];
                        const p8 = skel[idx - 1];
                        const p9 = skel[idx - w - 1];

                        const b = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9;
                        if (b < 2 || b > 6) continue;

                        let a = 0;
                        if (!p2 && p3) a++;
                        if (!p3 && p4) a++;
                        if (!p4 && p5) a++;
                        if (!p5 && p6) a++;
                        if (!p6 && p7) a++;
                        if (!p7 && p8) a++;
                        if (!p8 && p9) a++;
                        if (!p9 && p2) a++;
                        if (a !== 1) continue;

                        if (step === 0) {
                            if (p2 * p4 * p6 !== 0) continue;
                            if (p4 * p6 * p8 !== 0) continue;
                        } else {
                            if (p2 * p4 * p8 !== 0) continue;
                            if (p2 * p6 * p8 !== 0) continue;
                        }
                        toDel[delLen++] = idx;
                    }
                }
                if (delLen > 0) {
                    changed = true;
                    for (let i = 0; i < delLen; i++) skel[toDel[i]] = 0;
                }
            }
        }

        // Remove redundant 4-connected L-corner staircase pixels on diagonals
        // (sequentially so 8-connectivity is strictly preserved and false deg>=3 junctions vanish)
        for (let y = 1; y < h - 1; y++) {
            const row = y * w;
            for (let x = 1; x < w - 1; x++) {
                const i = row + x;
                if (!skel[i]) continue;
                const n = skel[i - w], s = skel[i + w], l = skel[i - 1], r = skel[i + 1];
                const nw = skel[i - w - 1], ne = skel[i - w + 1], sw = skel[i + w - 1], se = skel[i + w + 1];
                // L-corner cases: two orthogonal 4-neighbors (which are 8-adjacent!) and opposite side empty
                if ((n && r && !l && !s && !sw) ||
                    (n && l && !r && !s && !se) ||
                    (s && r && !l && !n && !nw) ||
                    (s && l && !r && !n && !ne)) {
                    skel[i] = 0;
                }
            }
        }
        return skel;
    }

    function fillHeadCavities96(grid, size) {
        const n = size * size;
        const visited = new Uint8Array(n);
        const stack = new Int32Array(n);
        const comp = new Int32Array(n);

        for (let i = 0; i < n; i++) {
            if (grid[i] === 0 && !visited[i]) {
                let top = 0, len = 0;
                let touchesBorder = false;
                let minX = size, maxX = 0, minY = size, maxY = 0;
                stack[top++] = i;
                visited[i] = 1;
                while (top > 0) {
                    const cur = stack[--top];
                    comp[len++] = cur;
                    const x = cur % size, y = (cur - x) / size;
                    if (x === 0 || x === size - 1 || y === 0 || y === size - 1) touchesBorder = true;
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    if (y < minY) minY = y;
                    if (y > maxY) maxY = y;
                    if (x > 0 && grid[cur - 1] === 0 && !visited[cur - 1]) { visited[cur - 1] = 1; stack[top++] = cur - 1; }
                    if (x + 1 < size && grid[cur + 1] === 0 && !visited[cur + 1]) { visited[cur + 1] = 1; stack[top++] = cur + 1; }
                    if (y > 0 && grid[cur - size] === 0 && !visited[cur - size]) { visited[cur - size] = 1; stack[top++] = cur - size; }
                    if (y + 1 < size && grid[cur + size] === 0 && !visited[cur + size]) { visited[cur + size] = 1; stack[top++] = cur + size; }
                }
                if (!touchesBorder) {
                    const hw = maxX - minX + 1;
                    const hh = maxY - minY + 1;
                    const fillRatio = len / Math.max(1, hw * hh);
                    // Fill small glare holes unconditionally, and triangular/beveled wedge-head cavities
                    // (including hollow Winkelhaken 𒌋 in Sumerian/Babylonian) while preserving rectangular sign boxes (𒂍)
                    if (len <= 48 || (len <= 460 && hw <= 32 && hh <= 38 && fillRatio < 0.63)) {
                        for (let k = 0; k < len; k++) grid[comp[k]] = 1;
                    }
                }
            }
        }
    }

    function detectRadialStar(grid, dt, size) {
        let sumX = 0, sumY = 0, cnt = 0;
        let minX = size, maxX = 0, minY = size, maxY = 0;
        for (let y = 0; y < size; y++) {
            const row = y * size;
            for (let x = 0; x < size; x++) {
                if (grid[row + x]) {
                    sumX += x;
                    sumY += y;
                    cnt++;
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    if (y < minY) minY = y;
                    if (y > maxY) maxY = y;
                }
            }
        }
        if (cnt < 80) return false;
        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        const aspect = Math.max(bw, bh) / Math.max(1, Math.min(bw, bh));
        if (aspect > 1.48 || bw < 28 || bh < 28) return false;

        const rMax = Math.min(bw, bh) * 0.48;
        // Include central distance-transform peak as candidate intersection center
        let peakX = (minX + maxX) * 0.5, peakY = (minY + maxY) * 0.5, bestDt = -1;
        const x0 = Math.floor(minX + bw * 0.22), x1 = Math.ceil(maxX - bw * 0.22);
        const y0 = Math.floor(minY + bh * 0.22), y1 = Math.ceil(maxY - bh * 0.22);
        for (let y = y0; y <= y1; y++) {
            const row = y * size;
            for (let x = x0; x <= x1; x++) {
                if (dt[row + x] > bestDt) {
                    bestDt = dt[row + x];
                    peakX = x;
                    peakY = y;
                }
            }
        }
        const centers = [
            [sumX / cnt, sumY / cnt],
            [(minX + maxX) * 0.5, (minY + maxY) * 0.5],
            [peakX, peakY]
        ];

        for (const [cx, cy] of centers) {
            let centerInk = 0;
            const cr = Math.max(3, Math.round(rMax * 0.18));
            for (let dy = -cr; dy <= cr; dy++) {
                for (let dx = -cr; dx <= cr; dx++) {
                    const ix = Math.round(cx + dx), iy = Math.round(cy + dy);
                    if (ix >= 0 && ix < size && iy >= 0 && iy < size && grid[iy * size + ix]) centerInk++;
                }
            }
            if (centerInk < 4) continue;

            const sampleRay = (deg, fStart, fEnd) => {
                let bestOcc = 0;
                for (let off = -12; off <= 12; off += 3) {
                    const rad = (deg + off) * Math.PI / 180;
                    const ca = Math.cos(rad), sa = Math.sin(rad);
                    let hits = 0, steps = 0;
                    for (let f = fStart; f <= fEnd; f += 0.08) {
                        const rx = Math.round(cx + ca * rMax * f);
                        const ry = Math.round(cy + sa * rMax * f);
                        if (rx >= 0 && rx < size && ry >= 0 && ry < size) {
                            let near = 0;
                            for (let dy = -1; dy <= 1 && !near; dy++) {
                                for (let dx = -1; dx <= 1; dx++) {
                                    const nx = rx + dx, ny = ry + dy;
                                    if (nx >= 0 && nx < size && ny >= 0 && ny < size && grid[ny * size + nx]) {
                                        near = 1; break;
                                    }
                                }
                            }
                            hits += near;
                        }
                        steps++;
                    }
                    const occ = hits / Math.max(1, steps);
                    if (occ > bestOcc) bestOcc = occ;
                }
                return bestOcc;
            };

            let activeAxes = 0, diagActive = 0, cardActive = 0, outerActive = 0;
            for (let k = 0; k < 8; k++) {
                const occFull = sampleRay(k * 45, 0.22, 0.90);
                const occOuter = sampleRay(k * 45, 0.48, 0.90);
                if (occFull >= 0.55 && occOuter >= 0.35) {
                    activeAxes++;
                    if (occOuter >= 0.42) outerActive++;
                    if (k % 2 === 1) diagActive++;
                    else cardActive++;
                }
            }

            if (activeAxes < 7 || diagActive < 3 || cardActive < 3 || outerActive < 5) continue;

            let emptyGaps = 0;
            for (let k = 0; k < 8; k++) {
                const rad = (k * 45 + 22.5) * Math.PI / 180;
                const ca = Math.cos(rad), sa = Math.sin(rad);
                let hits = 0, steps = 0;
                for (let f = 0.64; f <= 0.92; f += 0.07) {
                    const rx = Math.round(cx + ca * rMax * f);
                    const ry = Math.round(cy + sa * rMax * f);
                    if (rx >= 0 && rx < size && ry >= 0 && ry < size && grid[ry * size + rx]) hits++;
                    steps++;
                }
                if (hits / Math.max(1, steps) <= 0.38) emptyGaps++;
            }

            if (emptyGaps >= 4) return true;
        }

        // Neo-Assyrian AN (𒀭) star variant: full-width horizontal + right vertical + symmetrical left X-crossing
        // with clear top-left/bottom-left corners and clear vertical gap between left cross and right vertical
        if (aspect <= 1.38) {
            let midHCols = 0;
            const hy0 = Math.floor(minY + bh * 0.42), hy1 = Math.ceil(minY + bh * 0.62);
            for (let x = minX; x <= maxX; x++) {
                let f = false;
                for (let y = hy0; y <= hy1; y++) { if (grid[y * size + x]) { f = true; break; } }
                if (f) midHCols++;
            }
            let rVRows = 0;
            const vx0 = Math.floor(minX + bw * 0.60);
            for (let y = minY; y <= maxY; y++) {
                let f = false;
                for (let x = vx0; x <= maxX; x++) { if (grid[y * size + x]) { f = true; break; } }
                if (f) rVRows++;
            }
            if (midHCols >= bw * 0.72 && rVRows >= bh * 0.68) {
                const gx0 = Math.floor(minX + bw * 0.45), gx1 = Math.ceil(minX + bw * 0.56);
                const gyTop = Math.floor(minY + bh * 0.38), gyBot = Math.ceil(minY + bh * 0.66);
                let gapPx = 0, gapTot = 0;
                for (let x = gx0; x <= gx1; x++) {
                    for (let y = minY; y <= gyTop; y++) { gapTot++; if (grid[y * size + x]) gapPx++; }
                    for (let y = gyBot; y <= maxY; y++) { gapTot++; if (grid[y * size + x]) gapPx++; }
                }
                const tlY1 = Math.floor(minY + bh * 0.22), blY0 = Math.ceil(minY + bh * 0.78);
                const lxMax = Math.floor(minX + bw * 0.50);
                let tlPx = 0, blPx = 0, cornerTot = 0;
                for (let x = minX; x <= lxMax; x++) {
                    for (let y = minY; y <= tlY1; y++) { cornerTot++; if (grid[y * size + x]) tlPx++; }
                    for (let y = blY0; y <= maxY; y++) { if (grid[y * size + x]) blPx++; }
                }
                const cxMax = Math.floor(minX + bw * 0.44);
                const cyU0 = Math.floor(minY + bh * 0.24), cyU1 = Math.floor(minY + bh * 0.44);
                const cyL0 = Math.ceil(minY + bh * 0.58), cyL1 = Math.ceil(minY + bh * 0.78);
                let lUp = 0, lDn = 0, qTot = 0;
                for (let x = minX; x <= cxMax; x++) {
                    for (let y = cyU0; y <= cyU1; y++) { qTot++; if (grid[y * size + x]) lUp++; }
                    for (let y = cyL0; y <= cyL1; y++) { if (grid[y * size + x]) lDn++; }
                }
                if (gapPx <= Math.max(4, gapTot * 0.02) &&
                    tlPx <= Math.max(4, cornerTot * 0.025) &&
                    blPx <= Math.max(4, cornerTot * 0.025) &&
                    lUp >= Math.max(12, qTot * 0.05) &&
                    lDn >= Math.max(12, qTot * 0.05)) {
                    return true;
                }
            }
        }
        return false;
    }

    // Check foreground bridge strictly (D > 0 everywhere) between (x0, y0) and (x1, y1)
    function hasForegroundBridge(dt, size, x0, y0, x1, y1) {
        const dist = Math.hypot(x1 - x0, y1 - y0);
        const steps = Math.max(2, Math.ceil(dist));
        for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const px = Math.round(x0 + (x1 - x0) * t);
            const py = Math.round(y0 + (y1 - y0) * t);
            if (px < 0 || px >= size || py < 0 || py >= size) return false;
            if (dt[py * size + px] <= 0) {
                // Allow 1px diagonal-step quantization tolerance only if immediate neighbor has D > 0
                let neighborFg = false;
                for (let dy = -1; dy <= 1 && !neighborFg; dy++) {
                    for (let dx = -1; dx <= 1; dx++) {
                        const nx = px + dx, ny = py + dy;
                        if (nx >= 0 && nx < size && ny >= 0 && ny < size && dt[ny * size + nx] > 0) {
                            neighborFg = true; break;
                        }
                    }
                }
                if (!neighborFg) return false;
            }
        }
        return true;
    }

    function rdpSimplify(pts, eps) {
        if (pts.length <= 2) return pts.slice();
        const p0 = pts[0], p1 = pts[pts.length - 1];
        const dx = p1.x - p0.x, dy = p1.y - p0.y;
        const lenSq = dx * dx + dy * dy;
        let maxD = 0, maxIdx = 0;
        for (let i = 1; i < pts.length - 1; i++) {
            let d;
            if (lenSq < 1e-6) {
                d = Math.hypot(pts[i].x - p0.x, pts[i].y - p0.y);
            } else {
                const t = ((pts[i].x - p0.x) * dx + (pts[i].y - p0.y) * dy) / lenSq;
                const px = p0.x + t * dx, py = p0.y + t * dy;
                d = Math.hypot(pts[i].x - px, pts[i].y - py);
            }
            if (d > maxD) { maxD = d; maxIdx = i; }
        }
        if (maxD > eps) {
            const left = rdpSimplify(pts.slice(0, maxIdx + 1), eps);
            const right = rdpSimplify(pts.slice(maxIdx), eps);
            return left.slice(0, -1).concat(right);
        }
        return [p0, p1];
    }

    function buildWedgeRecord(x1, y1, x2, y2, headWidth, wedgeClass, normInfo) {
        const { offX, offY, drawW, drawH } = normInfo;
        const nx1 = clamp((x1 - offX) / Math.max(1, drawW), 0, 1);
        const ny1 = clamp((y1 - offY) / Math.max(1, drawH), 0, 1);
        const nx2 = clamp((x2 - offX) / Math.max(1, drawW), 0, 1);
        const ny2 = clamp((y2 - offY) / Math.max(1, drawH), 0, 1);
        const cx = (nx1 + nx2) * 0.5;
        const cy = (ny1 + ny2) * 0.5;
        const length = Math.hypot(nx2 - nx1, ny2 - ny1);
        const hwNorm = clamp(headWidth / Math.max(1, Math.max(drawW, drawH)), 0.04, 0.9);
        const angle = wedgeClass === 'a' ? 0 : Math.atan2(y2 - y1, x2 - x1);
        const type = wedgeClass === 'a' ? 'angle'
            : (wedgeClass === 'h' ? 'horizontal'
                : (wedgeClass === 'v' ? 'vertical' : 'diagonal'));
        return {
            type,
            wedgeClass,
            cx, cy,
            x1: nx1, y1: ny1,
            x2: nx2, y2: ny2,
            length,
            headWidth: hwNorm,
            angle
        };
    }

    function findDistancePeaksInComponent(compPixels, dt, size, minPeakD, minSpacing) {
        const compSet = new Uint8Array(size * size);
        for (let k = 0; k < compPixels.length; k++) compSet[compPixels[k]] = 1;

        const candidates = [];
        for (let k = 0; k < compPixels.length; k++) {
            const idx = compPixels[k];
            const d = dt[idx];
            if (d < minPeakD) continue;
            const x = idx % size;
            const y = (idx - x) / size;
            let isLocalMax = true;
            for (let dy = -2; dy <= 2 && isLocalMax; dy++) {
                for (let dx = -2; dx <= 2; dx++) {
                    if (dx === 0 && dy === 0) continue;
                    const nx = x + dx, ny = y + dy;
                    if (nx >= 0 && nx < size && ny >= 0 && ny < size) {
                        const ni = ny * size + nx;
                        if (compSet[ni] && dt[ni] > d + 0.01) {
                            isLocalMax = false;
                            break;
                        }
                    }
                }
            }
            if (isLocalMax) candidates.push({ x, y, d });
        }

        candidates.sort((a, b) => b.d - a.d);
        const peaks = [];
        for (const c of candidates) {
            let distinct = true;
            for (const p of peaks) {
                const dist = Math.hypot(c.x - p.x, c.y - p.y);
                if (dist < minSpacing) {
                    distinct = false;
                    break;
                }
                // Check valley along segment c <-> p: require concave dip OR substantial separation
                const steps = Math.max(4, Math.ceil(dist));
                let minAlong = Infinity;
                for (let s = 1; s < steps; s++) {
                    const t = s / steps;
                    const mx = Math.round(p.x + (c.x - p.x) * t);
                    const my = Math.round(p.y + (c.y - p.y) * t);
                    const dv = dt[my * size + mx];
                    if (dv < minAlong) minAlong = dv;
                }
                if (minAlong >= 0.72 * Math.min(c.d, p.d) && dist < 2.3 * Math.max(c.d, p.d)) {
                    distinct = false;
                    break;
                }
            }
            if (distinct) peaks.push(c);
        }
        return peaks;
    }

    function classifyLineAngle(angle) {
        const deg = Math.abs(angle * 180 / Math.PI);
        if (deg <= 20 || deg >= 160) return 'h';
        if (Math.abs(deg - 90) <= 20) return 'v';
        return 'd';
    }

    function analyzeWedgesFromBinary(binary, width, height) {
        const norm = normalizeBinaryToSquare(binary, width, height, WEDGE_NORM_SIZE, WEDGE_PAD);
        if (!norm) {
            return { h: 0, v: 0, d: 0, a: 0, total: 0, isStar: false, wedges: [] };
        }
        const S = WEDGE_NORM_SIZE;
        const grid = norm.grid;
        fillHeadCavities96(grid, S);
        const dt = computeDistanceTransform(grid, S, S);

        // 1. Radial Star Guard (𒀭 / DINGIR)
        if (detectRadialStar(grid, dt, S)) {
            let sumX = 0, sumY = 0, cnt = 0;
            let minX = S, maxX = 0, minY = S, maxY = 0;
            for (let y = 0; y < S; y++) {
                const row = y * S;
                for (let x = 0; x < S; x++) {
                    if (grid[row + x]) {
                        sumX += x; sumY += y; cnt++;
                        if (x < minX) minX = x;
                        if (x > maxX) maxX = x;
                        if (y < minY) minY = y;
                        if (y > maxY) maxY = y;
                    }
                }
            }
            const cx = sumX / cnt, cy = sumY / cnt;
            const r = Math.max(16, Math.min(maxX - minX, maxY - minY) * 0.46);
            const hw = Math.max(6, r * 0.25);
            const dOff = r * 0.7071;
            const wedges = [
                buildWedgeRecord(cx - r, cy, cx + r, cy, hw, 'h', norm),
                buildWedgeRecord(cx, cy - r, cx, cy + r, hw, 'v', norm),
                buildWedgeRecord(cx - dOff, cy - dOff, cx + dOff, cy + dOff, hw, 'd', norm),
                buildWedgeRecord(cx - dOff, cy + dOff, cx + dOff, cy - dOff, hw, 'd', norm)
            ];
            return { h: 1, v: 1, d: 2, a: 0, total: 4, isStar: true, wedges };
        }

        // 2. Label 8-connected foreground components & skeletonize
        const skel = zhangSuenSkeleton(grid, S, S);
        const compMap = new Int32Array(S * S);
        const components = [];
        const stack = new Int32Array(S * S);

        for (let i = 0; i < S * S; i++) {
            if (grid[i] && compMap[i] === 0) {
                const cid = components.length + 1;
                const pixels = [];
                let top = 0;
                let minX = S, maxX = 0, minY = S, maxY = 0;
                let maxD = 0, sumX = 0, sumY = 0;
                stack[top++] = i;
                compMap[i] = cid;
                while (top > 0) {
                    const cur = stack[--top];
                    pixels.push(cur);
                    const px = cur % S, py = (cur - px) / S;
                    sumX += px; sumY += py;
                    if (px < minX) minX = px;
                    if (px > maxX) maxX = px;
                    if (py < minY) minY = py;
                    if (py > maxY) maxY = py;
                    if (dt[cur] > maxD) maxD = dt[cur];
                    for (let dy = -1; dy <= 1; dy++) {
                        const ny = py + dy;
                        if (ny < 0 || ny >= S) continue;
                        for (let dx = -1; dx <= 1; dx++) {
                            if (dx === 0 && dy === 0) continue;
                            const nx = px + dx;
                            if (nx < 0 || nx >= S) continue;
                            const ni = ny * S + nx;
                            if (grid[ni] && compMap[ni] === 0) {
                                compMap[ni] = cid;
                                stack[top++] = ni;
                            }
                        }
                    }
                }
                components.push({
                    cid,
                    pixels,
                    minX, maxX, minY, maxY,
                    bw: maxX - minX + 1,
                    bh: maxY - minY + 1,
                    maxD,
                    cx: sumX / pixels.length,
                    cy: sumY / pixels.length
                });
            }
        }

        const finalWedges = [];
        const maxCompPixels = components.reduce((m, c) => Math.max(m, c.pixels.length), 0);

        // 3. Process each connected component
        for (const comp of components) {
            if (comp.pixels.length < 12) continue;
            // Ignore tiny detached anti-aliased serif chips next to much larger wedge components
            if (maxCompPixels > 180 && comp.pixels.length < 36 && comp.maxD < 2.2 && Math.max(comp.bw, comp.bh) < 12) continue;

            const maxDim = Math.max(comp.bw, comp.bh);
            const minDim = Math.min(comp.bw, comp.bh);
            const aspect = maxDim / Math.max(1, minDim);
            const headDiameter = comp.maxD * 2;

            // Check if component is purely compact / multi-Winkelhaken blob (no elongated shaft)
            // E.g. single '𒌋', touching '𒌋𒌋', touching '𒌍'
            const compSkelIdx = [];
            for (let k = 0; k < comp.pixels.length; k++) {
                const idx = comp.pixels[k];
                if (skel[idx]) compSkelIdx.push(idx);
            }

            // Detect touching or standalone Winkelhaken blobs (𒌋, 𒌋𒌋, 𒌍):
            // Distinguish from straight wedges (𒀸, 𒁹) by checking that the component is NOT a thin tail shaft
            const isCompactMultiAngle = (
                comp.maxD >= 4.5 &&
                minDim >= 10 &&
                maxDim <= Math.max(54, 4.2 * headDiameter) &&
                aspect <= 2.20 &&
                (comp.pixels.length / (comp.bw * comp.bh)) >= 0.19
            );

            if (isCompactMultiAngle) {
                // Guard: a Winkelhaken (𒌋) or touching Winkelhaken cluster has no remaining box-window holes
                // and slices cross at most 2 arms (multi-wedge grids like 𒁖, 𒉈, 𒂍 cross >= 3 bars per slice)
                let multiBarSlices = 0;
                const totalRowSlices = comp.bh;
                for (let y = comp.minY; y <= comp.maxY; y++) {
                    const row = y * S;
                    let runs = 0, inFg = false;
                    for (let x = comp.minX; x <= comp.maxX; x++) {
                        const fg = compMap[row + x] === comp.cid;
                        if (fg && !inFg) { runs++; inFg = true; }
                        else if (!fg) inFg = false;
                    }
                    if (runs >= 3) multiBarSlices++;
                }
                let multiColSlices = 0;
                for (let x = comp.minX; x <= comp.maxX; x++) {
                    let runs = 0, inFg = false;
                    for (let y = comp.minY; y <= comp.maxY; y++) {
                        const fg = compMap[y * S + x] === comp.cid;
                        if (fg && !inFg) { runs++; inFg = true; }
                        else if (!fg) inFg = false;
                    }
                    if (runs >= 3) multiColSlices++;
                }
                const isMultiBarGrid = (multiBarSlices > totalRowSlices * 0.15) || (multiColSlices > comp.bw * 0.15);

                if (!isMultiBarGrid) {
                    const peaks = findDistancePeaksInComponent(comp.pixels, dt, S, Math.max(4.0, comp.maxD * 0.62), 9);
                    const multiBlobValid = (peaks.length >= 2 && maxDim <= 3.3 * headDiameter &&
                        comp.bw <= 2.5 * headDiameter && comp.bh <= 2.5 * headDiameter);
                    if (multiBlobValid) {
                        // Multiple distinct thick heads in compact blob (touching 𒌋𒌋, 𒌍)
                        for (const p of peaks) {
                            const sz = Math.max(10, p.d * 2.2);
                            finalWedges.push(buildWedgeRecord(p.x - sz * 0.4, p.y, p.x + sz * 0.4, p.y, p.d * 2, 'a', norm));
                        }
                        continue;
                    } else if (aspect <= 2.22 && comp.maxD >= 5.5) {
                        // Massive solid triangle core (e.g. Babylonian 𒌋) with low aspect ratio
                        if (aspect <= 1.55 && comp.maxD >= 10.5 && maxDim <= 3.1 * headDiameter) {
                            const sz = Math.max(10, maxDim * 0.85);
                            finalWedges.push(buildWedgeRecord(comp.cx - sz * 0.4, comp.cy, comp.cx + sz * 0.4, comp.cy, comp.maxD * 2, 'a', norm));
                            continue;
                        }
                        // Check whether component has a long thin shaft (median thickness low) vs compact Winkelhaken (𒌋)
                        const majorIsH = comp.bw >= comp.bh;
                        const spanMaj = majorIsH ? comp.bw : comp.bh;
                        const sliceCounts = new Int32Array(spanMaj);
                        for (let k = 0; k < comp.pixels.length; k++) {
                            const idx = comp.pixels[k];
                            const px = idx % S, py = (idx - px) / S;
                            const pos = majorIsH ? (px - comp.minX) : (py - comp.minY);
                            sliceCounts[pos]++;
                        }
                        const sortedSlices = Array.from(sliceCounts).sort((a, b) => a - b);
                        const medianSlice = sortedSlices[Math.floor(spanMaj * 0.5)] || 0;
                        // A wedge shaft (𒀸/𒁹) or thin cross (𒉽) has thin median slice (<= 0.21 * minDim); a Winkelhaken (𒌋) is thick/wide in middle
                        if (medianSlice > minDim * 0.22) {
                            const sz = Math.max(10, maxDim * 0.85);
                            finalWedges.push(buildWedgeRecord(comp.cx - sz * 0.4, comp.cy, comp.cx + sz * 0.4, comp.cy, comp.maxD * 2, 'a', norm));
                            continue;
                        }
                    }
                }
            }

            // 4. Build skeleton graph for elongated or compound components
            const skelSet = new Uint8Array(S * S);
            for (let k = 0; k < compSkelIdx.length; k++) skelSet[compSkelIdx[k]] = 1;

            const neighborsOf = (idx) => {
                const x = idx % S, y = (idx - x) / S;
                const res = [];
                for (let dy = -1; dy <= 1; dy++) {
                    const ny = y + dy;
                    if (ny < 0 || ny >= S) continue;
                    for (let dx = -1; dx <= 1; dx++) {
                        if (dx === 0 && dy === 0) continue;
                        const nx = x + dx;
                        if (nx < 0 || nx >= S) continue;
                        const ni = ny * S + nx;
                        if (skelSet[ni]) res.push(ni);
                    }
                }
                return res;
            };

            // Track junctions whose V-horns were pruned so shaft gets true head radius & orientation
            const headBoostAtPixel = new Map();

            // Iteratively prune V-horn head forks and short triangular head-spurs at junctions
            let pruned = true;
            let pruneGuard = 0;
            while (pruned && pruneGuard < 8) {
                pruned = false;
                pruneGuard++;
                const deg = new Uint8Array(S * S);
                for (let k = 0; k < compSkelIdx.length; k++) {
                    const idx = compSkelIdx[k];
                    if (skelSet[idx]) deg[idx] = neighborsOf(idx).length;
                }

                const branchKill = new Set();

                // Pass A: Recognize symmetric open V-horn wedge heads at junctions (e.g. Sumerian/Assyrian 𒀸, 𒁹)
                for (let k = 0; k < compSkelIdx.length; k++) {
                    const jIdx = compSkelIdx[k];
                    if (!skelSet[jIdx] || deg[jIdx] < 3) continue;
                    const jx = jIdx % S, jy = (jIdx - jx) / S;
                    const jNbrs = neighborsOf(jIdx);
                    const branches = [];

                    for (const nb of jNbrs) {
                        const path = [nb];
                        let prev = jIdx, cur = nb;
                        while (path.length < 200) {
                            if (deg[cur] !== 2) break;
                            const nn = neighborsOf(cur);
                            let next = -1;
                            for (let m = 0; m < nn.length; m++) {
                                if (nn[m] !== prev) { next = nn[m]; break; }
                            }
                            if (next === -1) break;
                            path.push(next);
                            prev = cur;
                            cur = next;
                        }
                        const endIdx = path[path.length - 1];
                        const ex = endIdx % S, ey = (endIdx - ex) / S;
                        const dist = Math.hypot(ex - jx, ey - jy);
                        branches.push({
                            path,
                            endIdx,
                            ex, ey,
                            len: path.length,
                            dist,
                            isTerm: deg[endIdx] === 1,
                            ux: dist > 1e-4 ? (ex - jx) / dist : 0,
                            uy: dist > 1e-4 ? (ey - jy) / dist : 0
                        });
                    }

                    // Look for a primary shaft branch + two backward symmetric terminal V-horn branches
                    let bestFork = null;
                    for (let si = 0; si < branches.length; si++) {
                        const shaft = branches[si];
                        if (shaft.dist < 10 && shaft.len < 12) continue;
                        const termCands = [];
                        for (let bi = 0; bi < branches.length; bi++) {
                            if (bi === si) continue;
                            const b = branches[bi];
                            if (!b.isTerm || b.len > 28 || b.dist > 24) continue;
                            const dotProd = b.ux * shaft.ux + b.uy * shaft.uy;
                            if (dotProd < -0.18) termCands.push(b);
                        }
                        if (termCands.length >= 2) {
                            for (let a = 0; a < termCands.length; a++) {
                                for (let b = a + 1; b < termCands.length; b++) {
                                    const b1 = termCands[a], b2 = termCands[b];
                                    const cr1 = b1.ux * shaft.uy - b1.uy * shaft.ux;
                                    const cr2 = b2.ux * shaft.uy - b2.uy * shaft.ux;
                                    if (cr1 * cr2 >= 0) continue; // must lie on opposite sides of shaft
                                    const minL = Math.min(b1.dist, b2.dist);
                                    const maxL = Math.max(b1.dist, b2.dist);
                                    if (minL < 0.35 * maxL) continue;
                                    if (shaft.isTerm && maxL > 0.72 * shaft.dist) continue;
                                    const cosOpen = clamp(b1.ux * b2.ux + b1.uy * b2.uy, -1, 1);
                                    const openDeg = Math.acos(cosOpen) * 180 / Math.PI;
                                    if (openDeg >= 28 && openDeg <= 155) {
                                        bestFork = { b1, b2 };
                                        break;
                                    }
                                }
                                if (bestFork) break;
                            }
                        }
                        if (bestFork) break;
                    }

                    if (bestFork) {
                        for (const p of bestFork.b1.path) branchKill.add(p);
                        for (const p of bestFork.b2.path) branchKill.add(p);
                        const span = Math.hypot(bestFork.b1.ex - bestFork.b2.ex, bestFork.b1.ey - bestFork.b2.ey);
                        const prevBoost = headBoostAtPixel.get(jIdx) || 0;
                        if (span * 0.5 > prevBoost) headBoostAtPixel.set(jIdx, span * 0.5);
                    }
                }

                // Pass B: Prune short thick-head terminal spurs (classic solid wedge head corners)
                for (let k = 0; k < compSkelIdx.length; k++) {
                    const start = compSkelIdx[k];
                    if (!skelSet[start] || deg[start] !== 1 || branchKill.has(start)) continue;

                    const path = [start];
                    let prev = -1, cur = start, hitJunction = -1;
                    while (true) {
                        const nbrs = neighborsOf(cur);
                        let next = -1;
                        for (let ni = 0; ni < nbrs.length; ni++) {
                            if (nbrs[ni] !== prev) { next = nbrs[ni]; break; }
                        }
                        if (next === -1) break;
                        path.push(next);
                        if (deg[next] >= 3) { hitJunction = next; break; }
                        if (deg[next] === 1) break;
                        prev = cur;
                        cur = next;
                        if (path.length > 200) break;
                    }

                    if (hitJunction !== -1) {
                        const sx = start % S, sy = (start - sx) / S;
                        const jx = hitJunction % S, jy = (hitJunction - jx) / S;
                        const branchDist = Math.hypot(sx - jx, sy - jy);
                        const dJunc = dt[hitJunction];
                        const dStart = dt[start];

                        let maxOtherLen = 0;
                        const jNbrs = neighborsOf(hitJunction);
                        const secondToLast = path[path.length - 2];
                        for (const jn of jNbrs) {
                            if (jn === secondToLast) continue;
                            let p2 = hitJunction, c2 = jn, steps2 = 1;
                            while (steps2 < 120) {
                                const nn = neighborsOf(c2);
                                let nx2 = -1;
                                for (let m = 0; m < nn.length; m++) {
                                    if (nn[m] !== p2) { nx2 = nn[m]; break; }
                                }
                                if (nx2 === -1) break;
                                steps2++;
                                if (deg[nx2] !== 2) break;
                                p2 = c2;
                                c2 = nx2;
                            }
                            if (steps2 > maxOtherLen) maxOtherLen = steps2;
                        }

                        const spurLimit = Math.max(6, 2.0 * dJunc);
                        if (path.length <= spurLimit &&
                            branchDist <= Math.max(6, 1.85 * dJunc) &&
                            path.length < 0.55 * Math.max(8, maxOtherLen) &&
                            dStart <= dJunc + 0.8) {
                            for (let p = 0; p < path.length - 1; p++) branchKill.add(path[p]);
                        }
                    }
                }

                if (branchKill.size > 0) {
                    for (const pk of branchKill) skelSet[pk] = 0;
                    pruned = true;
                }
            }

            // Trace all remaining skeleton edges between nodes (deg != 2)
            const deg = new Uint8Array(S * S);
            const nodes = [];
            for (let k = 0; k < compSkelIdx.length; k++) {
                const idx = compSkelIdx[k];
                if (!skelSet[idx]) continue;
                const d = neighborsOf(idx).length;
                deg[idx] = d;
                if (d !== 2) nodes.push(idx);
            }

            const visitedEdges = new Set();
            const chains = [];
            for (const nIdx of nodes) {
                const nbrs = neighborsOf(nIdx);
                for (const nb of nbrs) {
                    const edgeKey = nIdx < nb ? `${nIdx}_${nb}` : `${nb}_${nIdx}`;
                    if (visitedEdges.has(edgeKey)) continue;

                    const chain = [nIdx, nb];
                    visitedEdges.add(edgeKey);
                    let prev = nIdx, cur = nb;
                    while (deg[cur] === 2) {
                        const nn = neighborsOf(cur);
                        let next = -1;
                        for (let m = 0; m < nn.length; m++) {
                            if (nn[m] !== prev) { next = nn[m]; break; }
                        }
                        if (next === -1) break;
                        const ek2 = cur < next ? `${cur}_${next}` : `${next}_${cur}`;
                        if (visitedEdges.has(ek2)) break;
                        visitedEdges.add(ek2);
                        chain.push(next);
                        prev = cur;
                        cur = next;
                        if (chain.length > 400) break;
                    }
                    // Also mark reverse end key so we don't re-traverse from other node
                    if (chain.length >= 2) {
                        const a = chain[chain.length - 1], b = chain[chain.length - 2];
                        visitedEdges.add(a < b ? `${a}_${b}` : `${b}_${a}`);
                        chains.push(chain);
                    }
                }
            }

            // Handle closed loops with no deg!=2 nodes
            for (let k = 0; k < compSkelIdx.length; k++) {
                const idx = compSkelIdx[k];
                if (!skelSet[idx] || deg[idx] !== 2) continue;
                const nbrs = neighborsOf(idx);
                if (nbrs.length < 2) continue;
                const ek = idx < nbrs[0] ? `${idx}_${nbrs[0]}` : `${nbrs[0]}_${idx}`;
                if (visitedEdges.has(ek)) continue;
                const chain = [idx, nbrs[0]];
                visitedEdges.add(ek);
                let prev = idx, cur = nbrs[0];
                while (cur !== idx) {
                    const nn = neighborsOf(cur);
                    let next = -1;
                    for (let m = 0; m < nn.length; m++) {
                        if (nn[m] !== prev) { next = nn[m]; break; }
                    }
                    if (next === -1) break;
                    const ek2 = cur < next ? `${cur}_${next}` : `${next}_${cur}`;
                    if (visitedEdges.has(ek2)) break;
                    visitedEdges.add(ek2);
                    chain.push(next);
                    prev = cur;
                    cur = next;
                    if (chain.length > 400) break;
                }
                if (chain.length >= 4) chains.push(chain);
            }

            // Convert chains -> RDP simplified straight elementary segments
            const segs = [];
            for (const chain of chains) {
                const pts = chain.map(idx => {
                    const x = idx % S, y = (idx - x) / S;
                    return { x, y, d: dt[idx], boost: headBoostAtPixel.get(idx) || 0 };
                });
                const simp = rdpSimplify(pts, 2.0);
                for (let s = 0; s < simp.length - 1; s++) {
                    const a = simp[s], b = simp[s + 1];
                    const len = Math.hypot(b.x - a.x, b.y - a.y);
                    if (len < 3.5) continue;

                    // Sample D along start quarter and end quarter to determine head -> tail orientation
                    let dStart = Math.max(a.d, a.boost), dEnd = Math.max(b.d, b.boost);
                    let dMaxSeg = Math.max(dStart, dEnd), dSum = 0;
                    const nSamp = Math.max(4, Math.ceil(len));
                    let sQ1 = 0, cQ1 = 0, sQ2 = 0, cQ2 = 0;
                    for (let q = 0; q <= nSamp; q++) {
                        const t = q / nSamp;
                        const sx = Math.round(a.x + (b.x - a.x) * t);
                        const sy = Math.round(a.y + (b.y - a.y) * t);
                        const dv = (sx >= 0 && sx < S && sy >= 0 && sy < S) ? dt[sy * S + sx] : 0;
                        dSum += dv;
                        if (dv > dMaxSeg) dMaxSeg = dv;
                        if (t <= 0.30) { sQ1 += dv; cQ1++; }
                        if (t >= 0.70) { sQ2 += dv; cQ2++; }
                    }
                    const q1Mean = Math.max(cQ1 ? sQ1 / cQ1 : dStart, a.boost * 0.9);
                    const q2Mean = Math.max(cQ2 ? sQ2 / cQ2 : dEnd, b.boost * 0.9);
                    let hx = a.x, hy = a.y, tx = b.x, ty = b.y;
                    let headD = q1Mean, tailD = q2Mean;
                    if (q2Mean > q1Mean + 0.15) {
                        hx = b.x; hy = b.y; tx = a.x; ty = a.y;
                        headD = q2Mean; tailD = q1Mean;
                    }
                    segs.push({
                        x1: hx, y1: hy,
                        x2: tx, y2: ty,
                        len,
                        angle: Math.atan2(ty - hy, tx - hx),
                        headD,
                        tailD,
                        maxD: dMaxSeg,
                        meanD: dSum / (nSamp + 1),
                        hasClearHead: headD > tailD * 1.18 + 0.2,
                        merged: false
                    });
                }
            }

            // 5. Strict Foreground-Only Collinear Stroke Linking Across Crossings
            // Iteratively merge compatible segments that share a foreground bridge (D > 0)
            let mergedAny = true;
            let mergePass = 0;
            while (mergedAny && mergePass < 6) {
                mergedAny = false;
                mergePass++;
                for (let i = 0; i < segs.length; i++) {
                    if (segs[i].merged) continue;
                    for (let j = i + 1; j < segs.length; j++) {
                        if (segs[j].merged) continue;
                        const A = segs[i], B = segs[j];

                        // Check axial direction compatibility (<= 22°)
                        if (axisAngleDiff(A.angle, B.angle) > 22 * Math.PI / 180) continue;

                        // Find closest pair of endpoints between A and B
                        const pairs = [
                            { ax: A.x2, ay: A.y2, bx: B.x1, by: B.y1, aOut: false, bOut: true }, // A tail -> B head (natural!)
                            { ax: A.x1, ay: A.y1, bx: B.x2, by: B.y2, aOut: true, bOut: false }, // B tail -> A head
                            { ax: A.x2, ay: A.y2, bx: B.x2, by: B.y2, aOut: false, bOut: false }, // tail-to-tail (opposing!)
                            { ax: A.x1, ay: A.y1, bx: B.x1, by: B.y1, aOut: true, bOut: true }   // head-to-head (opposing!)
                        ];
                        let bestPair = pairs[0], bestDist = Infinity;
                        for (const p of pairs) {
                            const d = Math.hypot(p.ax - p.bx, p.ay - p.by);
                            if (d < bestDist) { bestDist = d; bestPair = p; }
                        }

                        const dAvg = Math.max(1.5, (A.meanD + B.meanD) * 0.5);
                        if (bestDist > Math.max(10, 3.0 * dAvg)) continue;

                        // Forbid merging two opposing wedges pointing head-to-head or tail-to-tail
                        if (bestPair.aOut === bestPair.bOut && A.hasClearHead && B.hasClearHead) continue;
                        // Forbid merging separate stacked coaxial wedges where thin tail touches a wide flared head (e.g. 𒀀)
                        if (!bestPair.aOut && bestPair.bOut && B.hasClearHead && B.headD > A.tailD * 1.38 + 0.4) continue;
                        if (bestPair.aOut && !bestPair.bOut && A.hasClearHead && A.headD > B.tailD * 1.38 + 0.4) continue;

                        // Lateral offset check: distance from B midpoint to A's infinite line
                        const ux = Math.cos(A.angle), uy = Math.sin(A.angle);
                        const bmx = (B.x1 + B.x2) * 0.5 - A.x1;
                        const bmy = (B.y1 + B.y2) * 0.5 - A.y1;
                        const latOffset = Math.abs(bmx * uy - bmy * ux);
                        if (latOffset > Math.max(4.0, 1.2 * dAvg)) continue;

                        // Strict foreground-only bridge check (D > 0)
                        if (bestDist > 1.5 && !hasForegroundBridge(dt, S, bestPair.ax, bestPair.ay, bestPair.bx, bestPair.by)) {
                            continue;
                        }

                        // Merge A and B into one continuous wedge
                        const allPts = [
                            { x: A.x1, y: A.y1, d: A.headD },
                            { x: A.x2, y: A.y2, d: A.tailD },
                            { x: B.x1, y: B.y1, d: B.headD },
                            { x: B.x2, y: B.y2, d: B.tailD }
                        ];
                        // Project onto combined axis to pick extreme endpoints
                        const axDir = Math.cos(A.angle), ayDir = Math.sin(A.angle);
                        let minP = allPts[0], maxP = allPts[0], minProj = Infinity, maxProj = -Infinity;
                        for (const pt of allPts) {
                            const proj = pt.x * axDir + pt.y * ayDir;
                            if (proj < minProj) { minProj = proj; minP = pt; }
                            if (proj > maxProj) { maxProj = proj; maxP = pt; }
                        }
                        let hx = minP.x, hy = minP.y, tx = maxP.x, ty = maxP.y;
                        let hd = minP.d, td = maxP.d;
                        if (maxP.d > minP.d + 0.25) {
                            hx = maxP.x; hy = maxP.y; tx = minP.x; ty = minP.y;
                            hd = maxP.d; td = minP.d;
                        }
                        segs[i] = {
                            x1: hx, y1: hy,
                            x2: tx, y2: ty,
                            len: Math.hypot(tx - hx, ty - hy),
                            angle: Math.atan2(ty - hy, tx - hx),
                            headD: hd,
                            tailD: td,
                            maxD: Math.max(A.maxD, B.maxD),
                            meanD: (A.meanD * A.len + B.meanD * B.len) / Math.max(1, A.len + B.len),
                            hasClearHead: hd > td * 1.15 + 0.2,
                            merged: false
                        };
                        segs[j].merged = true;
                        mergedAny = true;
                    }
                }
            }

            // 6. Check surviving segments + detect parallel touching shafts & 2-arm open chevrons (<, >, v)
            const activeSegs = segs.filter(s => !s.merged && s.len >= 6.5);

            // If skeleton produced 0 long segments on a weirdly shaped thick piece, treat peak as Winkelhaken
            if (activeSegs.length === 0 && comp.maxD >= 2.5) {
                const sz = Math.max(10, comp.maxD * 2.2);
                finalWedges.push(buildWedgeRecord(comp.cx - sz * 0.4, comp.cy, comp.cx + sz * 0.4, comp.cy, comp.maxD * 2, 'a', norm));
                continue;
            }

            // Split fused parallel shafts (e.g., two vertical/horizontal wedges merged side-by-side along entire body)
            const splitSegs = [];
            for (const seg of activeSegs) {
                const perpX = -Math.sin(seg.angle), perpY = Math.cos(seg.angle);
                const maxPerp = Math.ceil(seg.maxD * 2.2);
                if (seg.len >= 16 && seg.maxD >= 4.2 && seg.len / (seg.maxD * 2) < 2.2) {
                    // Sample perpendicular profile across mid-section (45%..75% toward tail or mid)
                    const mx = (seg.x1 + seg.x2) * 0.5, my = (seg.y1 + seg.y2) * 0.5;
                    const prof = [];
                    for (let r = -maxPerp; r <= maxPerp; r++) {
                        const sx = Math.round(mx + perpX * r);
                        const sy = Math.round(my + perpY * r);
                        prof.push((sx >= 0 && sx < S && sy >= 0 && sy < S) ? dt[sy * S + sx] : 0);
                    }
                    // Look for two distinct peaks separated by a deep valley
                    const pks = [];
                    for (let r = 2; r < prof.length - 2; r++) {
                        if (prof[r] >= 2.0 && prof[r] >= prof[r - 1] && prof[r] >= prof[r + 1] &&
                            prof[r] >= prof[r - 2] && prof[r] >= prof[r + 2]) {
                            pks.push({ idx: r, val: prof[r] });
                        }
                    }
                    if (pks.length >= 2) {
                        const p1 = pks[0], p2 = pks[pks.length - 1];
                        if (p2.idx - p1.idx >= 5) {
                            let minV = Infinity;
                            for (let r = p1.idx + 1; r < p2.idx; r++) {
                                if (prof[r] < minV) minV = prof[r];
                            }
                            if (minV < 0.62 * Math.min(p1.val, p2.val)) {
                                const off1 = p1.idx - maxPerp;
                                const off2 = p2.idx - maxPerp;
                                splitSegs.push({
                                    ...seg,
                                    x1: seg.x1 + perpX * off1, y1: seg.y1 + perpY * off1,
                                    x2: seg.x2 + perpX * off1, y2: seg.y2 + perpY * off1
                                });
                                splitSegs.push({
                                    ...seg,
                                    x1: seg.x1 + perpX * off2, y1: seg.y1 + perpY * off2,
                                    x2: seg.x2 + perpX * off2, y2: seg.y2 + perpY * off2
                                });
                                continue;
                            }
                        }
                    }
                }
                splitSegs.push(seg);
            }

            // Split coaxial stacked wedges (e.g. two verticals stacked in one column in Sumerian/Assyrian 𒀀)
            // where a thin neck tapers to a sharp 2x+ second head flare and tapers down again
            const ptToSegDist = (px, py, s) => {
                const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
                const l2 = dx * dx + dy * dy;
                if (l2 < 1e-6) return Math.hypot(px - s.x1, py - s.y1);
                const t = clamp(((px - s.x1) * dx + (py - s.y1) * dy) / l2, 0, 1);
                return Math.hypot(px - (s.x1 + t * dx), py - (s.y1 + t * dy));
            };
            const coaxialSegs = [];
            for (const seg of splitSegs) {
                if (seg.len >= 34) {
                    const ux = (seg.x2 - seg.x1) / seg.len;
                    const uy = (seg.y2 - seg.y1) / seg.len;
                    const perpX = -uy, perpY = ux;
                    const nSamples = Math.max(12, Math.floor(seg.len / 2));
                    const widths = [];
                    const ts = [];
                    for (let k = 0; k <= nSamples; k++) {
                        const t = k / nSamples;
                        const px = seg.x1 + (seg.x2 - seg.x1) * t;
                        const py = seg.y1 + (seg.y2 - seg.y1) * t;
                        let lSpan = 0, rSpan = 0;
                        while (lSpan < 24) {
                            const sx = Math.round(px - perpX * (lSpan + 1));
                            const sy = Math.round(py - perpY * (lSpan + 1));
                            if (sx < 0 || sx >= S || sy < 0 || sy >= S || compMap[sy * S + sx] !== comp.cid) break;
                            lSpan++;
                        }
                        while (rSpan < 24) {
                            const sx = Math.round(px + perpX * (rSpan + 1));
                            const sy = Math.round(py + perpY * (rSpan + 1));
                            if (sx < 0 || sx >= S || sy < 0 || sy >= S || compMap[sy * S + sx] !== comp.cid) break;
                            rSpan++;
                        }
                        ts.push(t);
                        // If both sides extend >= 20px, it's a long crossing bar rather than a coaxial wedge head
                        widths.push((lSpan >= 20 && rSpan >= 20) ? -1 : (lSpan + rSpan + 1));
                    }
                    let splitAtT = -1, neckT = -1;
                    let minNeckW = Infinity, minNeckIdx = -1;
                    for (let k = 1; k < widths.length - 3; k++) {
                        const t = ts[k], wVal = widths[k];
                        if (wVal < 0) continue;
                        if (t >= 0.06 && t <= 0.55 && wVal < minNeckW) {
                            minNeckW = wVal;
                            minNeckIdx = k;
                        }
                        if (minNeckIdx >= 0 && t > ts[minNeckIdx] + 0.03 && t <= 0.65 && minNeckW <= 14 &&
                            wVal >= Math.max(12, minNeckW * 1.75)) {
                            // Verify no perpendicular crossing segment passes near this bulge
                            const bx = seg.x1 + (seg.x2 - seg.x1) * t;
                            const by = seg.y1 + (seg.y2 - seg.y1) * t;
                            let hasCross = false;
                            for (const other of splitSegs) {
                                if (other === seg || other.len < 24) continue;
                                if (axisAngleDiff(seg.angle, other.angle) >= 35 * Math.PI / 180 &&
                                    ptToSegDist(bx, by, other) <= 10) {
                                    hasCross = true; break;
                                }
                            }
                            if (hasCross) continue;
                            // Confirm width tapers back down into a second shaft downstream
                            let minAfter = Infinity;
                            for (let k2 = k + 2; k2 < widths.length && ts[k2] <= t + 0.38; k2++) {
                                if (widths[k2] > 0 && widths[k2] < minAfter) minAfter = widths[k2];
                            }
                            if (minAfter <= wVal * 0.62) {
                                neckT = ts[minNeckIdx];
                                splitAtT = t;
                                break;
                            }
                        }
                    }
                    if (splitAtT > 0 && neckT >= 0.05) {
                        const nx = seg.x1 + (seg.x2 - seg.x1) * neckT;
                        const ny = seg.y1 + (seg.y2 - seg.y1) * neckT;
                        const sx = seg.x1 + (seg.x2 - seg.x1) * splitAtT;
                        const sy = seg.y1 + (seg.y2 - seg.y1) * splitAtT;
                        const l1 = Math.hypot(nx - seg.x1, ny - seg.y1);
                        const l2 = Math.hypot(seg.x2 - sx, seg.y2 - sy);
                        if (l1 >= 4 && l2 >= 14) {
                            coaxialSegs.push({
                                ...seg,
                                x2: nx, y2: ny,
                                len: l1,
                                tailD: Math.max(1.5, minNeckW * 0.5)
                            });
                            coaxialSegs.push({
                                ...seg,
                                x1: sx, y1: sy,
                                len: l2,
                                headD: Math.max(seg.headD, minNeckW * 1.1)
                            });
                            continue;
                        }
                    }
                }
                coaxialSegs.push(seg);
            }

            // Filter out leftover short head-horn stubs & touching-head bridges between parallel shafts
            const longShafts = coaxialSegs.filter(s => s.len >= 22);
            const cleanedSegs = coaxialSegs.filter(seg => {
                if (seg.len >= 76) return true;
                // 1) Short stub or backward thin serif-horn near a long shaft's head
                const mx = (seg.x1 + seg.x2) * 0.5, my = (seg.y1 + seg.y2) * 0.5;
                for (const ls of longShafts) {
                    if (ls === seg) continue;
                    // Never prune a collinear coaxial wedge stacked above/below ls (e.g. upper-right vertical of 𒀀)
                    if (axisAngleDiff(seg.angle, ls.angle) < 20 * Math.PI / 180) continue;
                    if (seg.len < 16 && seg.len < 0.36 * ls.len) {
                        const dHead = Math.hypot(mx - ls.x1, my - ls.y1);
                        const dEnd1 = Math.hypot(seg.x1 - ls.x1, seg.y1 - ls.y1);
                        const dEnd2 = Math.hypot(seg.x2 - ls.x1, seg.y2 - ls.y1);
                        if (dHead <= Math.max(16, ls.headD * 1.6) || Math.min(dEnd1, dEnd2) <= 10) {
                            return false;
                        }
                    }
                    // Asymmetric tall serif horn (e.g. Assyrian 𒀸/𒁹) starting at ls.head and pointing backward
                    if (seg.len < 0.72 * ls.len && seg.tailD <= 4.0) {
                        const dHead1 = Math.hypot(seg.x1 - ls.x1, seg.y1 - ls.y1);
                        if (dHead1 <= 8) {
                            const ux = Math.cos(ls.angle), uy = Math.sin(ls.angle);
                            const sx = Math.cos(seg.angle), sy = Math.sin(seg.angle);
                            if (ux * sx + uy * sy < -0.15) {
                                let tipShared = false;
                                for (const other of longShafts) {
                                    if (other === ls || other === seg) continue;
                                    if (Math.hypot(seg.x2 - other.x1, seg.y2 - other.y1) < 10 ||
                                        Math.hypot(seg.x2 - other.x2, seg.y2 - other.y2) < 10) {
                                        tipShared = true;
                                        break;
                                    }
                                }
                                if (!tipShared) return false;
                            }
                        }
                    }
                }
                // 2) Flared head-rim bar or touching-head bridge orthogonal to 1 or 2+ parallel cardinal shafts
                // (e.g. Assyrian 𒋰, 𒈫, 𒀀, Babylonian 𒁹/𒀀) without deleting diagonal chevron arms (𒌍)
                if (longShafts.length >= 1 && seg.len <= 72 && classifyLineAngle(seg.angle) !== 'd') {
                    const parallelHeadHits = [];
                    for (const ls of longShafts) {
                        if (ls === seg || classifyLineAngle(ls.angle) === 'd') continue;
                        if (axisAngleDiff(seg.angle, ls.angle) < 65 * Math.PI / 180) continue;
                        const dHeadToSeg = ptToSegDist(ls.x1, ls.y1, seg);
                        const lux = (ls.x2 - ls.x1) / ls.len, luy = (ls.y2 - ls.y1) / ls.len;
                        const projMid = (mx - ls.x1) * lux + (my - ls.y1) * luy;
                        if (dHeadToSeg <= 22 && projMid <= 0.16 * ls.len && projMid >= -24) {
                            parallelHeadHits.push(ls);
                        }
                    }
                    if (parallelHeadHits.length >= 2) {
                        // Ensure parallel shafts point roughly the same way
                        const refAng = parallelHeadHits[0].angle;
                        const allAligned = parallelHeadHits.every(ls => axisAngleDiff(refAng, ls.angle) <= 22 * Math.PI / 180);
                        if (allAligned) {
                            // Measure how far seg overshoots past the outer shafts' heads along seg's direction
                            const sux = Math.cos(seg.angle), suy = Math.sin(seg.angle);
                            const pS1 = seg.x1 * sux + seg.y1 * suy;
                            const pS2 = seg.x2 * sux + seg.y2 * suy;
                            const sMin = Math.min(pS1, pS2), sMax = Math.max(pS1, pS2);
                            let hMin = Infinity, hMax = -Infinity;
                            let maxProj = -Infinity;
                            let minHeadAxial = Infinity, maxHeadAxial = -Infinity;
                            const rux = Math.cos(refAng), ruy = Math.sin(refAng);
                            const sameDir = parallelHeadHits.every(ls =>
                                (Math.cos(ls.angle) * rux + Math.sin(ls.angle) * ruy) >= 0.90);
                            if (!sameDir) { /* opposing shafts (e.g. 𒀊) are not touching parallel heads */ } else {
                            for (const ls of parallelHeadHits) {
                                const ph = ls.x1 * sux + ls.y1 * suy;
                                if (ph < hMin) hMin = ph;
                                if (ph > hMax) hMax = ph;
                                const ha = ls.x1 * rux + ls.y1 * ruy;
                                if (ha < minHeadAxial) minHeadAxial = ha;
                                if (ha > maxHeadAxial) maxHeadAxial = ha;
                                const lux = (ls.x2 - ls.x1) / ls.len, luy = (ls.y2 - ls.y1) / ls.len;
                                const pM = (mx - ls.x1) * lux + (my - ls.y1) * luy;
                                if (pM > maxProj) maxProj = pM;
                            }
                            const overLeft = Math.max(0, hMin - sMin);
                            const overRight = Math.max(0, sMax - hMax);
                            // Real head bridges link aligned head rims (not staggered verticals like 𒀊)
                            if (maxHeadAxial - minHeadAxial <= 12 && maxProj <= 10 &&
                                Math.min(overLeft, overRight) <= 12 && Math.max(overLeft, overRight) <= 32) {
                                return false;
                            }
                            }
                        }
                    } else if (parallelHeadHits.length === 1 && seg.len <= 52 && seg.maxD <= 7.5) {
                        // Single shaft flat-top head rim (e.g. Babylonian 𒁹 at 48x48):
                        // must sit ahead of shaft skeleton start (projMid <= -8) and extend >= 6px on BOTH sides
                        const ls = parallelHeadHits[0];
                        if (axisAngleDiff(seg.angle, ls.angle) >= 70 * Math.PI / 180) {
                            const lux = (ls.x2 - ls.x1) / ls.len, luy = (ls.y2 - ls.y1) / ls.len;
                            const projMid1 = (mx - ls.x1) * lux + (my - ls.y1) * luy;
                            if (projMid1 <= -8) {
                                const sux = Math.cos(seg.angle), suy = Math.sin(seg.angle);
                                const pS1 = seg.x1 * sux + seg.y1 * suy;
                                const pS2 = seg.x2 * sux + seg.y2 * suy;
                                const ph = ls.x1 * sux + ls.y1 * suy;
                                const dLeft = ph - Math.min(pS1, pS2);
                                const dRight = Math.max(pS1, pS2) - ph;
                                if (dLeft >= 6 && dRight >= 6 && Math.max(dLeft, dRight) <= 28) {
                                    const asym = Math.max(dLeft, dRight) / Math.min(dLeft, dRight);
                                    if (asym <= 2.3) return false;
                                }
                            }
                        }
                    }
                }
                return true;
            });

            // Second tiny cleanup: remove orphan corner stubs (< 18px) left floating in head zone when head-rim was removed
            const noOrphanHeadStubs = cleanedSegs.filter(seg => {
                if (seg.len >= 18 || longShafts.length === 0) return true;
                for (const ls of longShafts) {
                    if (ls === seg) continue;
                    const lux = (ls.x2 - ls.x1) / ls.len, luy = (ls.y2 - ls.y1) / ls.len;
                    const mx = (seg.x1 + seg.x2) * 0.5, my = (seg.y1 + seg.y2) * 0.5;
                    const proj = (mx - ls.x1) * lux + (my - ls.y1) * luy;
                    const lat = Math.abs((mx - ls.x1) * (-luy) + (my - ls.y1) * lux);
                    // Never prune a collinear coaxial wedge stacked above/below ls (e.g. upper-right vertical of 𒀀),
                    // while still cleaning tiny off-axis corner stubs (< 11px, 5 < lat < 14)
                    if (axisAngleDiff(seg.angle, ls.angle) < 20 * Math.PI / 180 && (seg.len >= 11 || lat <= 5 || lat >= 14)) continue;
                    if (proj <= 0.14 * ls.len && proj >= -26 && lat <= 32 && seg.meanD <= 4.5) {
                        return false;
                    }
                }
                return true;
            });

            // Generalized multi-chevron (<, >, v) pairing pass (detects single 𒌋 and touching 𒌋𒌋, 𒌍)
            const pairCands = [];
            for (let i = 0; i < noOrphanHeadStubs.length; i++) {
                const sA = noOrphanHeadStubs[i];
                if (sA.len < 7 || sA.len > 86) continue;
                for (let j = i + 1; j < noOrphanHeadStubs.length; j++) {
                    const sB = noOrphanHeadStubs[j];
                    if (sB.len < 7 || sB.len > 86) continue;
                    const epA = [[sA.x1, sA.y1], [sA.x2, sA.y2]];
                    const epB = [[sB.x1, sB.y1], [sB.x2, sB.y2]];
                    let bestCornerDist = Infinity, iA = 0, iB = 0;
                    for (let ia = 0; ia < 2; ia++) {
                        for (let ib = 0; ib < 2; ib++) {
                            const d = Math.hypot(epA[ia][0] - epB[ib][0], epA[ia][1] - epB[ib][1]);
                            if (d < bestCornerDist) { bestCornerDist = d; iA = ia; iB = ib; }
                        }
                    }
                    if (bestCornerDist > 10.5) continue;
                    const vx = (epA[iA][0] + epB[iB][0]) * 0.5;
                    const vy = (epA[iA][1] + epB[iB][1]) * 0.5;
                    const oA = epA[1 - iA], oB = epB[1 - iB];
                    const uAx = oA[0] - vx, uAy = oA[1] - vy;
                    const uBx = oB[0] - vx, uBy = oB[1] - vy;
                    const lA = Math.hypot(uAx, uAy), lB = Math.hypot(uBx, uBy);
                    if (lA < 7.5 || lB < 7.5) continue;
                    const cosAng = clamp((uAx * uBx + uAy * uBy) / (lA * lB), -1, 1);
                    const degAng = Math.acos(cosAng) * 180 / Math.PI;
                    if (degAng < 26 || degAng > 138) continue;

                    // Require genuine chevron symmetry (< / > opening horizontally, or v / ^ opening vertically)
                    const sameX = (uAx * uBx) / (lA * lB) > 0.04 && (uAy * uBy) < 0 &&
                        Math.abs(uAy) / lA >= 0.25 && Math.abs(uBy) / lB >= 0.25;
                    const sameY = (uAy * uBy) / (lA * lB) > 0.10 && (uAx * uBx) < 0 &&
                        Math.abs(uAx) / lA >= 0.25 && Math.abs(uBx) / lB >= 0.25;
                    if (!sameX && !sameY) continue;
                    const minRatio = sameX ? 0.24 : 0.42;
                    if (Math.min(lA, lB) < minRatio * Math.max(lA, lB)) continue;

                    // Ensure neither arm is just half of a straight X-crossing ray
                    let isCross = false;
                    for (let k = 0; k < noOrphanHeadStubs.length; k++) {
                        if (k === i || k === j) continue;
                        const sk = noOrphanHeadStubs[k];
                        if (sk.len >= 12 && ptToSegDist(vx, vy, sk) <= 6) {
                            const angA = Math.atan2(uAy, uAx), angB = Math.atan2(uBy, uBx);
                            if (axisAngleDiff(angA, sk.angle) < 22 * Math.PI / 180 ||
                                axisAngleDiff(angB, sk.angle) < 22 * Math.PI / 180) {
                                const skMidX = (sk.x1 + sk.x2) * 0.5 - vx;
                                const skMidY = (sk.y1 + sk.y2) * 0.5 - vy;
                                if ((skMidX * uAx + skMidY * uAy < -20) || (skMidX * uBx + skMidY * uBy < -20)) {
                                    isCross = true; break;
                                }
                            }
                        }
                    }
                    if (isCross) continue;

                    const lenRatio = Math.min(lA, lB) / Math.max(lA, lB);
                    pairCands.push({
                        i, j, vx, vy, oA, oB,
                        score: bestCornerDist - lenRatio * 4.0 - (sameX ? 6.0 : 0)
                    });
                }
            }

            pairCands.sort((a, b) => a.score - b.score);
            const usedChevronIdx = new Set();
            const matchedChevrons = [];
            for (const pc of pairCands) {
                if (usedChevronIdx.has(pc.i) || usedChevronIdx.has(pc.j)) continue;
                usedChevronIdx.add(pc.i);
                usedChevronIdx.add(pc.j);
                matchedChevrons.push(pc);
                const span = Math.max(12, Math.hypot(pc.oA[0] - pc.oB[0], pc.oA[1] - pc.oB[1]));
                const midOx = (pc.oA[0] + pc.oB[0]) * 0.5, midOy = (pc.oA[1] + pc.oB[1]) * 0.5;
                finalWedges.push(buildWedgeRecord(pc.vx, pc.vy, midOx, midOy, span * 0.7, 'a', norm));
            }

            // Suppress leftover touching-vertex bridges & tiny apex stubs belonging to matched chevrons
            const suppressedBridges = [];
            const remainingSegs = noOrphanHeadStubs.filter((seg, idx) => {
                if (usedChevronIdx.has(idx)) return false;
                if (matchedChevrons.length > 0 && seg.len <= 76) {
                    let near1 = false, near2 = false, passHits = 0;
                    for (const ch of matchedChevrons) {
                        if (Math.hypot(seg.x1 - ch.vx, seg.y1 - ch.vy) <= 14) near1 = true;
                        if (Math.hypot(seg.x2 - ch.vx, seg.y2 - ch.vy) <= 14) near2 = true;
                        if (ptToSegDist(ch.vx, ch.vy, seg) <= 12) passHits++;
                    }
                    if ((near1 && near2) || (matchedChevrons.length >= 2 && passHits >= 2 && classifyLineAngle(seg.angle) === 'h')) {
                        suppressedBridges.push(seg);
                        return false;
                    }
                    if ((near1 || near2) && seg.len <= 18) return false;
                }
                return true;
            });

            // Promote a 3rd merged Winkelhaken arm in a touching 2+ chevron cluster (e.g. Sumerian/Assyrian 𒌍)
            // when its short lower leg fused into the horizontal touch-line / neighboring chevron vertex
            if (matchedChevrons.length >= 2 && remainingSegs.length > 0 && remainingSegs.length <= 2) {
                const meanVy = matchedChevrons.reduce((s, c) => s + c.vy, 0) / matchedChevrons.length;
                for (let ri = remainingSegs.length - 1; ri >= 0; ri--) {
                    const seg = remainingSegs[ri];
                    if (classifyLineAngle(seg.angle) !== 'd' || seg.len < 18) continue;
                    // Find endpoint closest to the chevron baseline meanVy
                    const d1 = Math.abs(seg.y1 - meanVy), d2 = Math.abs(seg.y2 - meanVy);
                    const vx = d1 <= d2 ? seg.x1 : seg.x2;
                    const vy = d1 <= d2 ? seg.y1 : seg.y2;
                    if (Math.min(d1, d2) > 16) continue;
                    const minSep = matchedChevrons.reduce((m, c) => Math.min(m, Math.hypot(vx - c.vx, vy - c.vy)), Infinity);
                    if (minSep < 18) continue;
                    // Verify it touches a suppressed horizontal bridge OR lies adjacent to a matched chevron
                    const touchesBridge = suppressedBridges.some(br => ptToSegDist(vx, vy, br) <= 14) || minSep <= 38;
                    if (touchesBridge) {
                        const ox = d1 <= d2 ? seg.x2 : seg.x1;
                        const oy = d1 <= d2 ? seg.y2 : seg.y1;
                        finalWedges.push(buildWedgeRecord(vx, vy, ox, oy, Math.max(12, Math.abs(oy - vy)), 'a', norm));
                        remainingSegs.splice(ri, 1);
                    }
                }
            }

            // Detect 3-spoke Y-triangle skeleton of a single Winkelhaken (1 short apex spoke + 2 symmetric diagonal arms)
            if (matchedChevrons.length === 0 && remainingSegs.length === 3 && aspect <= 2.25 && comp.maxD >= 5.0) {
                const sortedByAng = remainingSegs.slice().sort((a, b) => a.len - b.len);
                const sShort = sortedByAng[0], sA = sortedByAng[1], sB = sortedByAng[2];
                const cA = classifyLineAngle(sA.angle), cB = classifyLineAngle(sB.angle);
                if (cA === 'd' && cB === 'd' && sShort.len <= 0.65 * Math.max(sA.len, sB.len)) {
                    const epA = [[sA.x1, sA.y1], [sA.x2, sA.y2]];
                    const epB = [[sB.x1, sB.y1], [sB.x2, sB.y2]];
                    let bestD = Infinity, iA = 0, iB = 0;
                    for (let ia = 0; ia < 2; ia++) for (let ib = 0; ib < 2; ib++) {
                        const dd = Math.hypot(epA[ia][0] - epB[ib][0], epA[ia][1] - epB[ib][1]);
                        if (dd < bestD) { bestD = dd; iA = ia; iB = ib; }
                    }
                    if (bestD <= 10) {
                        const vx = (epA[iA][0] + epB[iB][0]) * 0.5;
                        const vy = (epA[iA][1] + epB[iB][1]) * 0.5;
                        const oA = epA[1 - iA], oB = epB[1 - iB];
                        const uAx = oA[0] - vx, uAy = oA[1] - vy;
                        const uBx = oB[0] - vx, uBy = oB[1] - vy;
                        const lA = Math.hypot(uAx, uAy), lB = Math.hypot(uBx, uBy);
                        const degAng = Math.acos(clamp((uAx * uBx + uAy * uBy) / Math.max(1e-4, lA * lB), -1, 1)) * 180 / Math.PI;
                        if (degAng >= 50 && degAng <= 140) {
                            const span = Math.max(12, Math.hypot(oA[0] - oB[0], oA[1] - oB[1]));
                            finalWedges.push(buildWedgeRecord(comp.cx - span * 0.4, comp.cy, comp.cx + span * 0.4, comp.cy, comp.maxD * 2, 'a', norm));
                            continue;
                        }
                    }
                }
            }

            for (const seg of remainingSegs) {
                const headW = Math.max(4, seg.maxD * 2);
                const wClass = classifyLineAngle(seg.angle);
                // Short compact diagonal/hook protrusion without long shaft
                if (seg.len < 13 && seg.maxD >= 3.2 && headW / Math.max(1, seg.len) >= 0.68 && wClass === 'd' && longShafts.length === 0) {
                    finalWedges.push(buildWedgeRecord(seg.x1, seg.y1, seg.x2, seg.y2, headW, 'a', norm));
                } else {
                    finalWedges.push(buildWedgeRecord(seg.x1, seg.y1, seg.x2, seg.y2, headW, wClass, norm));
                }
            }
        }

        let h = 0, v = 0, d = 0, a = 0;
        for (const w of finalWedges) {
            if (w.wedgeClass === 'h') h++;
            else if (w.wedgeClass === 'v') v++;
            else if (w.wedgeClass === 'd') d++;
            else if (w.wedgeClass === 'a') a++;
        }

        return {
            h, v, d, a,
            total: h + v + d + a,
            isStar: false,
            wedges: finalWedges
        };
    }

    // -------------------------------------------------------------------------
    // 5. Vector Canvas Object Wedge Counting & Reconstruction
    // -------------------------------------------------------------------------

    function rasterizeFreehandObjects(freehandObjs, w, h) {
        const bin = new Uint8Array(w * h);
        const stampCircle = (cx, cy, r) => {
            const ir = Math.max(1, Math.ceil(r));
            const r2 = r * r;
            const y0 = Math.max(0, Math.floor(cy - ir)), y1 = Math.min(h - 1, Math.ceil(cy + ir));
            const x0 = Math.max(0, Math.floor(cx - ir)), x1 = Math.min(w - 1, Math.ceil(cx + ir));
            for (let y = y0; y <= y1; y++) {
                const dy = y - cy;
                for (let x = x0; x <= x1; x++) {
                    const dx = x - cx;
                    if (dx * dx + dy * dy <= r2) bin[y * w + x] = 1;
                }
            }
        };
        for (const obj of freehandObjs) {
            const pts = obj.points;
            if (!pts || pts.length === 0) continue;
            const r = Math.max(2, (obj.lineWidth || 6.5) * 0.5);
            if (pts.length === 1) {
                stampCircle(pts[0].x, pts[0].y, r);
                continue;
            }
            for (let i = 1; i < pts.length; i++) {
                const p0 = pts[i - 1], p1 = pts[i];
                const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
                const steps = Math.max(1, Math.ceil(dist / Math.max(1, r * 0.5)));
                for (let s = 0; s <= steps; s++) {
                    const t = s / steps;
                    stampCircle(p0.x + (p1.x - p0.x) * t, p0.y + (p1.y - p0.y) * t, r);
                }
            }
        }
        return bin;
    }

    function analyzeWedgesFromObjects(canvasObjects, fallbackRasterBinary, w, h) {
        const objs = Array.isArray(canvasObjects) ? canvasObjects : [];
        const cw = w || 400;
        const ch = h || 400;
        const maxDim = Math.max(cw, ch);

        if (objs.length === 0) {
            if (fallbackRasterBinary) {
                return analyzeWedgesFromBinary(fallbackRasterBinary, cw, ch);
            }
            return { h: 0, v: 0, d: 0, a: 0, total: 0, isStar: false, wedges: [] };
        }

        const wedges = [];
        const freehandObjs = [];
        let hCount = 0, vCount = 0, dCount = 0, aCount = 0;

        for (const obj of objs) {
            if (!obj) continue;
            if (obj.type === 'freehand') {
                freehandObjs.push(obj);
                continue;
            }
            if (obj.type === 'angle') {
                aCount++;
                const cx = clamp((obj.x || 0) / cw, 0, 1);
                const cy = clamp((obj.y || 0) / ch, 0, 1);
                const span = (obj.w || obj.h || 50) / maxDim;
                wedges.push({
                    type: 'angle',
                    wedgeClass: 'a',
                    cx, cy,
                    x1: clamp(cx - span * 0.4, 0, 1),
                    y1: cy,
                    x2: clamp(cx + span * 0.4, 0, 1),
                    y2: cy,
                    length: span,
                    headWidth: span,
                    angle: 0
                });
            } else {
                const baseAngle = obj.type === 'vertical' ? Math.PI / 2 : 0;
                const theta = wrapAngle(baseAngle + (obj.angle || 0));
                const absSin = Math.abs(Math.sin(theta));
                const absCos = Math.abs(Math.cos(theta));
                let wClass;
                if (absSin <= SIN20) {
                    wClass = 'h';
                    hCount++;
                } else if (absCos <= COS70) {
                    wClass = 'v';
                    vCount++;
                } else {
                    wClass = 'd';
                    dCount++;
                }

                const span = (obj.type === 'vertical' ? (obj.h || 80) : (obj.w || 80)) / maxDim;
                const thick = (obj.type === 'vertical' ? (obj.w || 34) : (obj.h || 34)) / maxDim;
                const cx = clamp((obj.x || 0) / cw, 0, 1);
                const cy = clamp((obj.y || 0) / ch, 0, 1);
                const dx = Math.cos(theta) * span * 0.5;
                const dy = Math.sin(theta) * span * 0.5;
                wedges.push({
                    type: wClass === 'h' ? 'horizontal' : (wClass === 'v' ? 'vertical' : 'diagonal'),
                    wedgeClass: wClass,
                    cx, cy,
                    x1: clamp(cx - dx, 0, 1),
                    y1: clamp(cy - dy, 0, 1),
                    x2: clamp(cx + dx, 0, 1),
                    y2: clamp(cy + dy, 0, 1),
                    length: span,
                    headWidth: thick,
                    angle: theta
                });
            }
        }

        // Only run raster analysis on freehand strokes (never double-counting vector wedges)
        if (freehandObjs.length > 0) {
            const fhBin = rasterizeFreehandObjects(freehandObjs, cw, ch);
            const fhRes = analyzeWedgesFromBinary(fhBin, cw, ch);
            hCount += fhRes.h;
            vCount += fhRes.v;
            dCount += fhRes.d;
            aCount += fhRes.a;
            for (const fw of fhRes.wedges) wedges.push(fw);
        }

        // Check radial star condition for reconstructed or drawn DINGIR:
        // Require the 4 strokes (1H + 1V + 2D) to genuinely intersect near a common center
        let isStar = false;
        if (hCount >= 1 && vCount >= 1 && dCount >= 2 && aCount === 0 && wedges.length === 4) {
            let mcx = 0, mcy = 0;
            for (let wi = 0; wi < 4; wi++) {
                mcx += wedges[wi].cx;
                mcy += wedges[wi].cy;
            }
            mcx *= 0.25;
            mcy *= 0.25;
            isStar = wedges.every(wg => {
                if ((wg.length || 0) < 0.20) return false;
                const dx = wg.x2 - wg.x1, dy = wg.y2 - wg.y1;
                const l2 = dx * dx + dy * dy;
                if (l2 < 1e-6) return false;
                const t = clamp(((mcx - wg.x1) * dx + (mcy - wg.y1) * dy) / l2, 0, 1);
                const dist = Math.hypot(mcx - (wg.x1 + t * dx), mcy - (wg.y1 + t * dy));
                return dist <= 0.16 && t >= 0.15 && t <= 0.85;
            });
        }

        return {
            h: hCount,
            v: vCount,
            d: dCount,
            a: aCount,
            total: hCount + vCount + dCount + aCount,
            isStar,
            wedges
        };
    }

    function reconstructObjectsFromWedges(wedgeAnalysis, canvasSize, roiTransform) {
        if (!wedgeAnalysis || !Array.isArray(wedgeAnalysis.wedges) || wedgeAnalysis.wedges.length === 0) {
            return [];
        }
        const cw = (typeof canvasSize === 'number' ? canvasSize : canvasSize && canvasSize.width) || 400;
        const ch = (typeof canvasSize === 'number' ? canvasSize : canvasSize && canvasSize.height) || 400;
        const tf = roiTransform || {};
        const pad = tf.pad !== undefined ? tf.pad : 28;
        const roiW = tf.roiW || (cw - pad * 2);
        const roiH = tf.roiH || (ch - pad * 2);
        const scale = tf.scale !== undefined ? tf.scale : Math.min((cw - pad * 2) / roiW, (ch - pad * 2) / roiH);
        const drawW = roiW * scale;
        const drawH = roiH * scale;
        const offX = tf.offX !== undefined ? tf.offX : (cw - drawW) * 0.5;
        const offY = tf.offY !== undefined ? tf.offY : (ch - drawH) * 0.5;
        const maxDrawDim = Math.max(drawW, drawH);

        return wedgeAnalysis.wedges.map((w, idx) => {
            const cx = offX + w.cx * drawW;
            const cy = offY + w.cy * drawH;
            const lenPx = Math.hypot((w.x2 - w.x1) * drawW, (w.y2 - w.y1) * drawH);
            const headPx = clamp((w.headWidth || 0.16) * maxDrawDim * 1.15, 24, 72);
            const id = 'recon_' + idx + '_' + Math.round(cx) + '_' + Math.round(cy);

            if (w.wedgeClass === 'a') {
                const sz = clamp(Math.max(lenPx, headPx), 36, 92);
                return { id, type: 'angle', x: cx, y: cy, w: sz, h: sz, angle: 0 };
            }
            if (w.wedgeClass === 'v') {
                const span = clamp(lenPx, 42, ch - pad);
                return {
                    id,
                    type: 'vertical',
                    x: cx,
                    y: cy,
                    w: clamp(headPx, 28, 68),
                    h: span,
                    angle: wrapAngle((w.angle || Math.PI / 2) - Math.PI / 2)
                };
            }
            // 'h' or 'd': rendered with horizontal glyph ('𒀸') rotated by rawAngle
            const span = clamp(lenPx, 42, cw - pad);
            return {
                id,
                type: 'horizontal',
                x: cx,
                y: cy,
                w: span,
                h: clamp(headPx, 28, 68),
                angle: wrapAngle(w.angle || 0)
            };
        });
    }

    // -------------------------------------------------------------------------
    // 6. Fast Feature Extraction, Corpus Indexing & Multi-Cue Sign Matching
    // -------------------------------------------------------------------------

    function decodeBase64Bits(b64, size) {
        const totalBits = size * size;
        const out = new Uint8Array(totalBits);
        let bytes;
        if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
            bytes = Buffer.from(b64, 'base64');
        } else {
            const binStr = atob(b64);
            bytes = new Uint8Array(binStr.length);
            for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
        }
        for (let i = 0; i < totalBits; i++) {
            out[i] = (bytes[i >> 3] >> (7 - (i & 7))) & 1;
        }
        return out;
    }

    // Compute lightweight 4x4 grid + 4x4x4 HOG + 4-dir projections directly from 48x48 binary
    function computeFastDescriptors48(bin48) {
        const S = BMP_SIZE;
        const grid16 = new Float32Array(16);
        const hog64 = new Float32Array(64);
        const proj = new Float32Array(48); // 12 bins x 4 orientations (H, V, D+, D-)
        const zone12 = new Float32Array(36); // 3x3 cells x 4 orientations (H, V, D+, D-)

        let fgCount = 0;
        for (let y = 0; y < S; y++) {
            const row = y * S;
            const gy = y >> 2; // 0..11 (12px cell -> /3 => 0..3)
            const cellY = (gy / 3) | 0;
            const zY = (y / 16) | 0;
            for (let x = 0; x < S; x++) {
                const v = bin48[row + x];
                if (!v) continue;
                fgCount++;
                const cellX = ((x >> 2) / 3) | 0;
                const cIdx = cellY * 4 + cellX;
                grid16[cIdx]++;

                // Local directional energy via 4-orientation boundary gradients on binary mask
                const l = x > 0 ? bin48[row + x - 1] : 0;
                const r = x < S - 1 ? bin48[row + x + 1] : 0;
                const u = y > 0 ? bin48[row - S + x] : 0;
                const d = y < S - 1 ? bin48[row + S + x] : 0;

                // Edge orientation perpendicular to gradient:
                // Vertical gradient (u-d) => Horizontal edge!
                // Horizontal gradient (l-r) => Vertical edge!
                const gx = r - l;
                const gyGrad = d - u;
                const eH = Math.abs(gyGrad) * 2 + (l && r ? 0.6 : 0);
                const eV = Math.abs(gx) * 2 + (u && d ? 0.6 : 0);
                const dl = (x > 0 && y > 0 ? bin48[row - S + x - 1] : 0);
                const dr = (x < S - 1 && y < S - 1 ? bin48[row + S + x + 1] : 0);
                const ur = (x < S - 1 && y > 0 ? bin48[row - S + x + 1] : 0);
                const bl = (x > 0 && y < S - 1 ? bin48[row + S + x - 1] : 0);
                const eDp = Math.abs(ur - bl) * 1.4 + (dl && dr ? 0.5 : 0); // +45 (top-left to bottom-right)
                const eDm = Math.abs(dr - dl) * 1.4 + (ur && bl ? 0.5 : 0); // -45 (bottom-left to top-right)

                const hBase = cIdx * 4;
                hog64[hBase] += eH;
                hog64[hBase + 1] += eV;
                hog64[hBase + 2] += eDp;
                hog64[hBase + 3] += eDm;

                const zBase = (zY * 3 + ((x / 16) | 0)) * 4;
                zone12[zBase] += eH;
                zone12[zBase + 1] += eV;
                zone12[zBase + 2] += eDp;
                zone12[zBase + 3] += eDm;

                const bH = (y >> 2);
                const bV = (x >> 2);
                const bDp = Math.min(11, ((x + y) * 12 / (2 * S)) | 0);
                const bDm = Math.min(11, ((x - y + S) * 12 / (2 * S)) | 0);
                proj[bH] += 1;
                proj[12 + bV] += 1;
                proj[24 + bDp] += 1;
                proj[36 + bDm] += 1;
            }
        }

        const l2Norm = (arr) => {
            let s = 0;
            for (let i = 0; i < arr.length; i++) s += arr[i] * arr[i];
            if (s > 1e-8) {
                const inv = 1 / Math.sqrt(s);
                for (let i = 0; i < arr.length; i++) arr[i] *= inv;
            }
        };
        l2Norm(grid16);
        l2Norm(hog64);
        l2Norm(proj);
        l2Norm(zone12);

        return {
            grid16,
            hog64,
            proj,
            zone12,
            inkRatio: fgCount / (S * S)
        };
    }

    // Build 4 orientation-channel binary maps + dilated soft grayscale map for Stage 2
    function computeStage2Maps(bin48) {
        const S = BMP_SIZE;
        const n = S * S;
        const chH = new Uint8Array(n);
        const chV = new Uint8Array(n);
        const chDp = new Uint8Array(n);
        const chDm = new Uint8Array(n);
        const soft = new Float32Array(n);

        for (let y = 0; y < S; y++) {
            const row = y * S;
            for (let x = 0; x < S; x++) {
                const idx = row + x;
                if (!bin48[idx]) continue;

                // Classify pixel's dominant local orientation via 3-pixel run / boundary cues
                const l = x > 0 ? bin48[idx - 1] : 0;
                const r = x < S - 1 ? bin48[idx + 1] : 0;
                const u = y > 0 ? bin48[idx - S] : 0;
                const d = y < S - 1 ? bin48[idx + S] : 0;
                const ul = (x > 0 && y > 0) ? bin48[idx - S - 1] : 0;
                const dr = (x < S - 1 && y < S - 1) ? bin48[idx + S + 1] : 0;
                const ur = (x < S - 1 && y > 0) ? bin48[idx - S + 1] : 0;
                const dl = (x > 0 && y < S - 1) ? bin48[idx + S - 1] : 0;

                const sH = (l && r ? 2 : (l || r ? 1 : 0)) + Math.abs(u - d) * 1.5;
                const sV = (u && d ? 2 : (u || d ? 1 : 0)) + Math.abs(l - r) * 1.5;
                const sDp = (ul && dr ? 2 : (ul || dr ? 1 : 0)) + Math.abs(ur - dl) * 1.2;
                const sDm = (ur && dl ? 2 : (ur || dl ? 1 : 0)) + Math.abs(ul - dr) * 1.2;

                const mx = Math.max(sH, sV, sDp, sDm);
                if (mx <= 0) {
                    chH[idx] = chV[idx] = 1;
                } else {
                    if (sH >= mx * 0.8) chH[idx] = 1;
                    if (sV >= mx * 0.8) chV[idx] = 1;
                    if (sDp >= mx * 0.8) chDp[idx] = 1;
                    if (sDm >= mx * 0.8) chDm[idx] = 1;
                }
            }
        }

        // Fast separable 5x5 soft-blur (radius 2) for shift & stroke-width tolerance
        const tmp = new Float32Array(n);
        for (let y = 0; y < S; y++) {
            const row = y * S;
            for (let x = 0; x < S; x++) {
                let acc = 0;
                for (let dx = -2; dx <= 2; dx++) {
                    const nx = x + dx;
                    if (nx >= 0 && nx < S && bin48[row + nx]) {
                        acc += (3 - Math.abs(dx));
                    }
                }
                tmp[row + x] = acc / 9;
            }
        }
        let softSq = 0;
        for (let y = 0; y < S; y++) {
            const row = y * S;
            for (let x = 0; x < S; x++) {
                let acc = 0;
                for (let dy = -2; dy <= 2; dy++) {
                    const ny = y + dy;
                    if (ny >= 0 && ny < S) acc += tmp[ny * S + x] * (3 - Math.abs(dy));
                }
                const v = acc / 9;
                soft[row + x] = v;
                softSq += v * v;
            }
        }

        return { chH, chV, chDp, chDm, soft, softSq };
    }

    // Fast 3-4 Chamfer distance transform on 48x48 binary (capped at 16.0)
    function computeChamfer48(bin48) {
        const S = BMP_SIZE;
        const n = S * S;
        const dt = new Float32Array(n);
        const INF = 64;
        for (let i = 0; i < n; i++) dt[i] = bin48[i] ? 0 : INF;

        for (let y = 0; y < S; y++) {
            const row = y * S;
            for (let x = 0; x < S; x++) {
                const idx = row + x;
                let v = dt[idx];
                if (v === 0) continue;
                if (x > 0) v = Math.min(v, dt[idx - 1] + 1);
                if (y > 0) {
                    v = Math.min(v, dt[idx - S] + 1);
                    if (x > 0) v = Math.min(v, dt[idx - S - 1] + 1.414);
                    if (x < S - 1) v = Math.min(v, dt[idx - S + 1] + 1.414);
                }
                dt[idx] = v;
            }
        }
        for (let y = S - 1; y >= 0; y--) {
            const row = y * S;
            for (let x = S - 1; x >= 0; x--) {
                const idx = row + x;
                let v = dt[idx];
                if (v === 0) continue;
                if (x < S - 1) v = Math.min(v, dt[idx + 1] + 1);
                if (y < S - 1) {
                    v = Math.min(v, dt[idx + S] + 1);
                    if (x < S - 1) v = Math.min(v, dt[idx + S + 1] + 1.414);
                    if (x > 0) v = Math.min(v, dt[idx + S - 1] + 1.414);
                }
                dt[idx] = Math.min(16, v);
            }
        }
        return dt;
    }

    function rotateBinary48(bin48, rad) {
        const S = BMP_SIZE;
        if (Math.abs(rad) < 0.01) return bin48;
        const out = new Uint8Array(S * S);
        const c = Math.cos(rad), s = Math.sin(rad);
        const half = (S - 1) * 0.5;
        for (let y = 0; y < S; y++) {
            const dy = y - half;
            for (let x = 0; x < S; x++) {
                const dx = x - half;
                const sx = Math.round(dx * c + dy * s + half);
                const sy = Math.round(-dx * s + dy * c + half);
                if (sx >= 0 && sx < S && sy >= 0 && sy < S && bin48[sy * S + sx]) {
                    out[y * S + x] = 1;
                }
            }
        }
        return out;
    }

    function downsampleSoft24(soft48) {
        const s24 = new Float32Array(24 * 24);
        let sq = 0;
        for (let y = 0; y < 24; y++) {
            const y0 = y * 2, y1 = y0 + 1;
            const r0 = y0 * 48, r1 = y1 * 48;
            for (let x = 0; x < 24; x++) {
                const x0 = x * 2;
                const v = (soft48[r0 + x0] + soft48[r0 + x0 + 1] + soft48[r1 + x0] + soft48[r1 + x0 + 1]) * 0.25;
                s24[y * 24 + x] = v;
                sq += v * v;
            }
        }
        return { s24, sq };
    }

    function softDice24Shifted(q24, qSq, t24, tSq, dx, dy) {
        const S = 24;
        let prod = 0;
        for (let y = 0; y < S; y++) {
            const ty = y + dy;
            if (ty < 0 || ty >= S) continue;
            const qRow = y * S;
            const tRow = ty * S;
            for (let x = 0; x < S; x++) {
                const tx = x + dx;
                if (tx < 0 || tx >= S) continue;
                const qv = q24[qRow + x];
                if (qv > 0) prod += qv * t24[tRow + tx];
            }
        }
        const den = qSq + tSq;
        if (den <= 1e-6) return 0;
        const dice = (2 * prod) / den;
        const cosDen = Math.sqrt(qSq * tSq);
        const cos = cosDen > 1e-6 ? prod / cosDen : dice;
        return 0.64 * dice + 0.36 * cos;
    }

    function buildQueryBundleFromBinary(bin48, aspect, rawBinary, rawW, rawH, precomputedWedges) {
        const desc = computeFastDescriptors48(bin48);
        const s2 = computeStage2Maps(bin48);
        const dtAll = computeChamfer48(bin48);
        const dtH = computeChamfer48(s2.chH);
        const dtV = computeChamfer48(s2.chV);
        const dtDp = computeChamfer48(s2.chDp);
        const dtDm = computeChamfer48(s2.chDm);

        const ptsAll = [], ptsH = [], ptsV = [], ptsDp = [], ptsDm = [];
        for (let y = 0; y < BMP_SIZE; y++) {
            const row = y * BMP_SIZE;
            for (let x = 0; x < BMP_SIZE; x++) {
                const idx = row + x;
                if (bin48[idx]) ptsAll.push(idx);
                if (s2.chH[idx]) ptsH.push(idx);
                if (s2.chV[idx]) ptsV.push(idx);
                if (s2.chDp[idx]) ptsDp.push(idx);
                if (s2.chDm[idx]) ptsDm.push(idx);
            }
        }

        // Precompute ±8° rotated, ±28% aspect-normalized, and ±1px thickness (erode/dilate) variants
        // Orientation Chamfers (dtH/V/Dp/Dm) are populated lazily only for winning variants
        const main24 = downsampleSoft24(s2.soft);
        const buildVar = (b48) => {
            const d = computeFastDescriptors48(b48);
            const m = computeStage2Maps(b48);
            const s24 = downsampleSoft24(m.soft);
            const dt = computeChamfer48(b48);
            const pts = [];
            for (let i = 0; i < BMP_SIZE * BMP_SIZE; i++) {
                if (b48[i]) pts.push(i);
            }
            return {
                _b48: b48,
                _m: m,
                grid16: d.grid16,
                hog64: d.hog64,
                s24: s24.s24,
                sq: s24.sq,
                dtAll: dt,
                ptsAll: new Int32Array(pts),
                dtH: null, dtV: null, dtDp: null, dtDm: null,
                ptsH: null, ptsV: null, ptsDp: null, ptsDm: null
            };
        };

        const rotM8Bin = rotateBinary48(bin48, -8 * Math.PI / 180);
        const rotP8Bin = rotateBinary48(bin48, 8 * Math.PI / 180);
        const srcBin = rawBinary || bin48;
        const srcW = rawW || BMP_SIZE;
        const srcH = rawH || BMP_SIZE;
        const normNarrow = normalizeBinaryToSquare(srcBin, srcW, srcH, BMP_SIZE, 2, 0.72);
        const normWide = normalizeBinaryToSquare(srcBin, srcW, srcH, BMP_SIZE, 2, 1.38);

        // Erode 1px (peel dilation) and Dilate 1px (bridge erosion) at 48x48
        const eroded48 = new Uint8Array(BMP_SIZE * BMP_SIZE);
        const dilated48 = new Uint8Array(BMP_SIZE * BMP_SIZE);
        let erCnt = 0, origCnt = ptsAll.length;
        for (let y = 0; y < BMP_SIZE; y++) {
            const r = y * BMP_SIZE;
            for (let x = 0; x < BMP_SIZE; x++) {
                const idx = r + x;
                const c = bin48[idx];
                const l = x > 0 ? bin48[idx - 1] : 0;
                const rt = x < BMP_SIZE - 1 ? bin48[idx + 1] : 0;
                const u = y > 0 ? bin48[idx - BMP_SIZE] : 0;
                const dn = y < BMP_SIZE - 1 ? bin48[idx + BMP_SIZE] : 0;
                if (c && (l + rt + u + dn >= 3)) { eroded48[idx] = 1; erCnt++; }
                if (c || l || rt || u || dn) dilated48[idx] = 1;
            }
        }

        const vMain = {
            grid16: desc.grid16, hog64: desc.hog64,
            s24: main24.s24, sq: main24.sq,
            dtAll, dtH, dtV, dtDp, dtDm,
            ptsAll: new Int32Array(ptsAll),
            ptsH: new Int32Array(ptsH),
            ptsV: new Int32Array(ptsV),
            ptsDp: new Int32Array(ptsDp),
            ptsDm: new Int32Array(ptsDm)
        };
        const variantsList = [
            vMain,
            buildVar(rotM8Bin),
            buildVar(rotP8Bin),
            buildVar(normNarrow ? normNarrow.grid : bin48),
            buildVar(normWide ? normWide.grid : bin48)
        ];
        // Source-resolution (e.g. 96x96 or deskewed ROI) 1px erosion & dilation undo camera blur / 1px morphological drift cleanly
        if (rawBinary && rawW && rawH && Math.max(rawW, rawH) >= 40 && rawW * rawH <= 24000) {
            const rn = rawW * rawH;
            const erSrc = new Uint8Array(rn);
            const dilSrc = new Uint8Array(rn);
            let srcFg = 0, erSrcCnt = 0;
            for (let y = 0; y < rawH; y++) {
                const row = y * rawW;
                for (let x = 0; x < rawW; x++) {
                    const idx = row + x;
                    const c = rawBinary[idx];
                    if (c) srcFg++;
                    const l = x > 0 ? rawBinary[idx - 1] : 0;
                    const rt = x < rawW - 1 ? rawBinary[idx + 1] : 0;
                    const u = y > 0 ? rawBinary[idx - rawW] : 0;
                    const dn = y < rawH - 1 ? rawBinary[idx + rawW] : 0;
                    if (c && l && rt && u && dn) { erSrc[idx] = 1; erSrcCnt++; }
                    if (c || l || rt || u || dn) dilSrc[idx] = 1;
                }
            }
            if (erSrcCnt >= Math.max(24, srcFg * 0.32)) {
                const eSrcNorm = normalizeBinaryToSquare(erSrc, rawW, rawH, BMP_SIZE, 2);
                if (eSrcNorm) {
                    variantsList.push(buildVar(eSrcNorm.grid));
                    variantsList.push(buildVar(rotateBinary48(eSrcNorm.grid, -8 * Math.PI / 180)));
                    variantsList.push(buildVar(rotateBinary48(eSrcNorm.grid, 8 * Math.PI / 180)));
                }
            }
            const dSrcNorm = normalizeBinaryToSquare(dilSrc, rawW, rawH, BMP_SIZE, 2);
            if (dSrcNorm) {
                variantsList.push(buildVar(dSrcNorm.grid));
                variantsList.push(buildVar(rotateBinary48(dSrcNorm.grid, -8 * Math.PI / 180)));
                variantsList.push(buildVar(rotateBinary48(dSrcNorm.grid, 8 * Math.PI / 180)));
            }
        }
        const hasSrcMorph = Boolean(rawBinary && rawW && rawH && Math.max(rawW, rawH) >= 40);
        if (erCnt >= Math.max(24, origCnt * 0.25)) {
            variantsList.push(buildVar(eroded48));
            if (erCnt >= origCnt * 0.45 && !hasSrcMorph) {
                variantsList.push(buildVar(rotateBinary48(eroded48, -8 * Math.PI / 180)));
                variantsList.push(buildVar(rotateBinary48(eroded48, 8 * Math.PI / 180)));
                const eNar = normalizeBinaryToSquare(eroded48, BMP_SIZE, BMP_SIZE, BMP_SIZE, 2, 0.72);
                const eWid = normalizeBinaryToSquare(eroded48, BMP_SIZE, BMP_SIZE, BMP_SIZE, 2, 1.38);
                if (eNar) variantsList.push(buildVar(eNar.grid));
                if (eWid) variantsList.push(buildVar(eWid.grid));
            }
        }
        variantsList.push(buildVar(dilated48));
        if (erCnt < origCnt * 0.42 && !hasSrcMorph) {
            variantsList.push(buildVar(rotateBinary48(dilated48, -8 * Math.PI / 180)));
            variantsList.push(buildVar(rotateBinary48(dilated48, 8 * Math.PI / 180)));
            const dNar = normalizeBinaryToSquare(dilated48, BMP_SIZE, BMP_SIZE, BMP_SIZE, 2, 0.72);
            const dWid = normalizeBinaryToSquare(dilated48, BMP_SIZE, BMP_SIZE, BMP_SIZE, 2, 1.38);
            if (dNar) variantsList.push(buildVar(dNar.grid));
            if (dWid) variantsList.push(buildVar(dWid.grid));
        }

        // Optional outlier-trimmed backup variant: if a small disconnected stray mark (< 18% of ink)
        // sits on an outer edge inflating the bounding box, keep a trimmed copy alongside full variants
        if (rawBinary && rawW && rawH && rawW * rawH <= 24000) {
            const rn = rawW * rawH;
            const rVis = new Uint8Array(rn);
            const rStk = new Int32Array(rn);
            const rComps = [];
            let totFg = 0;
            for (let i = 0; i < rn; i++) {
                if (rawBinary[i] && !rVis[i]) {
                    let top = 0, area = 0, mx = rawW, Mx = 0, my = rawH, My = 0;
                    const pix = [];
                    rStk[top++] = i; rVis[i] = 1;
                    while (top > 0) {
                        const c = rStk[--top];
                        pix.push(c);
                        area++; totFg++;
                        const x = c % rawW, y = (c / rawW) | 0;
                        if (x < mx) mx = x; if (x > Mx) Mx = x;
                        if (y < my) my = y; if (y > My) My = y;
                        for (let dy = -1; dy <= 1; dy++) {
                            const ny = y + dy; if (ny < 0 || ny >= rawH) continue;
                            for (let dx = -1; dx <= 1; dx++) {
                                if (!dx && !dy) continue;
                                const nx = x + dx; if (nx < 0 || nx >= rawW) continue;
                                const ni = ny * rawW + nx;
                                if (rawBinary[ni] && !rVis[ni]) { rVis[ni] = 1; rStk[top++] = ni; }
                            }
                        }
                    }
                    rComps.push({ area, mx, Mx, my, My, pix });
                }
            }
            if (rComps.length >= 2 && totFg > 60) {
                rComps.sort((a, b) => a.area - b.area);
                const smallest = rComps[0];
                if (smallest.area <= totFg * 0.22) {
                    const trimmed = new Uint8Array(rawBinary);
                    for (let k = 0; k < smallest.pix.length; k++) trimmed[smallest.pix[k]] = 0;
                    const tNorm = normalizeBinaryToSquare(trimmed, rawW, rawH, BMP_SIZE, 2);
                    if (tNorm) variantsList.push(buildVar(tNorm.grid));
                }
                // Also try trimming the leftmost detached small component if it isn't the smallest
                let minMx = rawW, maxMx = 0;
                for (let ci = 0; ci < rComps.length; ci++) {
                    if (rComps[ci].mx < minMx) minMx = rComps[ci].mx;
                    if (rComps[ci].Mx > maxMx) maxMx = rComps[ci].Mx;
                }
                const spanW = Math.max(1, maxMx - minMx + 1);
                const byLeft = rComps.slice().sort((a, b) => a.mx - b.mx);
                const leftComp = byLeft[0];
                if (leftComp !== smallest && leftComp.area <= totFg * 0.22 &&
                    (byLeft[1].mx - leftComp.Mx) >= 2 && (leftComp.Mx - leftComp.mx + 1) <= 0.34 * spanW) {
                    const trimmedL = new Uint8Array(rawBinary);
                    for (let k = 0; k < leftComp.pix.length; k++) trimmedL[leftComp.pix[k]] = 0;
                    const tLNorm = normalizeBinaryToSquare(trimmedL, rawW, rawH, BMP_SIZE, 2);
                    if (tLNorm) variantsList.push(buildVar(tLNorm.grid));
                }
            }
        }

        const wedges = precomputedWedges || analyzeWedgesFromBinary(rawBinary || bin48, rawW || BMP_SIZE, rawH || BMP_SIZE);

        return {
            _isQueryFeatures: true,
            bin48,
            aspect,
            ...desc,
            s2,
            soft24Variants: variantsList,
            dtAll, dtH, dtV, dtDp, dtDm,
            ptsAll: vMain.ptsAll,
            ptsH: vMain.ptsH,
            ptsV: vMain.ptsV,
            ptsDp: vMain.ptsDp,
            ptsDm: vMain.ptsDm,
            wedges
        };
    }

    function extractQueryFeatures(binaryOrRgba, width, height, precomputedWedges) {
        if (!binaryOrRgba) return null;
        let bin = binaryOrRgba;
        let w = width, h = height;

        // Detect RGBA input
        if (w && h && binaryOrRgba.length >= w * h * 4) {
            const res = preprocessImage(binaryOrRgba, w, h, { maxDim: 480 });
            bin = res.binary;
            w = res.width;
            h = res.height;
        } else if (!w || !h) {
            if (binaryOrRgba.binary) {
                bin = binaryOrRgba.binary;
                w = binaryOrRgba.width || binaryOrRgba.w;
                h = binaryOrRgba.height || binaryOrRgba.h;
                if (!w || !h) return null;
            } else {
                return null;
            }
        }

        // Only auto-deskew elongated tilted signs (high aspect & overwhelming alignment gain)
        // Never blindly rotate square/diamond signs (e.g. 𒋓, 𒉽) whose 45° edges mislead projection skew
        let useBin = bin, useW = w, useH = h;
        let origNorm48 = null;
        const preNorm = normalizeBinaryToSquare(bin, w, h, BMP_SIZE, 2);
        if (preNorm && Math.max(preNorm.bw, preNorm.bh) / Math.max(1, Math.min(preNorm.bw, preNorm.bh)) >= 1.75) {
            const dk = deskewROI(bin, w, h, { minX: 0, minY: 0, maxX: w - 1, maxY: h - 1 });
            if (dk && dk.binary && Math.abs(dk.skewRad) >= 0.08) {
                origNorm48 = preNorm.grid;
                useBin = dk.binary;
                useW = dk.w;
                useH = dk.h;
            }
        }

        const norm = normalizeBinaryToSquare(useBin, useW, useH, BMP_SIZE, 2);
        if (!norm) return null;
        const aspect = norm.bw / Math.max(1, norm.bh);
        const safeWedges = (precomputedWedges && typeof precomputedWedges.h === 'number' &&
            typeof precomputedWedges.v === 'number' && typeof precomputedWedges.d === 'number' &&
            typeof precomputedWedges.a === 'number')
            ? {
                h: precomputedWedges.h,
                v: precomputedWedges.v,
                d: precomputedWedges.d,
                a: precomputedWedges.a,
                total: precomputedWedges.h + precomputedWedges.v + precomputedWedges.d + precomputedWedges.a,
                isStar: Boolean(precomputedWedges.isStar),
                wedges: Array.isArray(precomputedWedges.wedges) ? precomputedWedges.wedges : []
            }
            : null;
        const bundle = buildQueryBundleFromBinary(norm.grid, aspect, useBin, useW, useH, safeWedges);
        if (bundle && origNorm48 && bundle.soft24Variants) {
            const od = computeFastDescriptors48(origNorm48);
            const os2 = computeStage2Maps(origNorm48);
            const os24 = downsampleSoft24(os2.soft);
            const odtAll = computeChamfer48(origNorm48);
            const oPtsAll = [];
            for (let k = 0; k < BMP_SIZE * BMP_SIZE; k++) if (origNorm48[k]) oPtsAll.push(k);
            bundle.soft24Variants.splice(1, 0, {
                grid16: od.grid16,
                hog64: od.hog64,
                s24: os24.s24,
                sq: os24.sq,
                dtAll: odtAll,
                ptsAll: new Int32Array(oPtsAll),
                _m: os2
            });
        }
        return bundle;
    }

    function buildRuntimeIndex(labatSignsData, corpusTemplates) {
        const entriesList = Array.isArray(labatSignsData) ? labatSignsData : [];
        const tmplSource = (corpusTemplates && Array.isArray(corpusTemplates.templates))
            ? corpusTemplates.templates
            : (Array.isArray(corpusTemplates) ? corpusTemplates : []);

        // 1. Group LABAT_SIGNS_DATA entries and readings per unique split token
        const tokenMap = Object.create(null);
        for (let i = 0; i < entriesList.length; i++) {
            const entry = entriesList[i];
            if (!entry || !entry.char) continue;
            const rawChar = String(entry.char).trim();
            const parts = rawChar.split('/');
            for (let p = 0; p < parts.length; p++) {
                const tok = parts[p].trim();
                if (!tok) continue;
                let rec = tokenMap[tok];
                if (!rec) {
                    rec = {
                        token: tok,
                        entries: [],
                        entrySet: new Set(),
                        readingSet: new Set(),
                        primaryEntry: null
                    };
                    tokenMap[tok] = rec;
                }
                if (!rec.entrySet.has(entry)) {
                    rec.entrySet.add(entry);
                    rec.entries.push(entry);
                    if (!rec.primaryEntry || (rawChar === tok && String(rec.primaryEntry.char).trim() !== tok)) {
                        rec.primaryEntry = entry;
                    }
                }
                if (entry.phoneticSub) rec.readingSet.add(String(entry.phoneticSub).trim());
            }
        }

        // Finalize token metadata
        const tokenMeta = Object.create(null);
        const tokens = Object.keys(tokenMap);
        for (let i = 0; i < tokens.length; i++) {
            const tok = tokens[i];
            const rec = tokenMap[tok];
            tokenMeta[tok] = {
                token: tok,
                entries: rec.entries,
                primaryEntry: rec.primaryEntry || rec.entries[0],
                allReadings: Array.from(rec.readingSet).join(' | ')
            };
        }

        // 2. Compile lightweight template descriptors from bitsB64
        const compiledTemplates = new Array(tmplSource.length);
        let validCount = 0;
        for (let i = 0; i < tmplSource.length; i++) {
            const t = tmplSource[i];
            if (!t || !t.token || !t.bitsB64) continue;
            const rawBin48 = decodeBase64Bits(t.bitsB64, BMP_SIZE);
            // Pure integer shift centering (zero resampling/blur) so 1:1 clean queries align at (0, 0)
            let tMinX = BMP_SIZE, tMaxX = -1, tMinY = BMP_SIZE, tMaxY = -1;
            for (let y = 0; y < BMP_SIZE; y++) {
                const row = y * BMP_SIZE;
                for (let x = 0; x < BMP_SIZE; x++) {
                    if (rawBin48[row + x]) {
                        if (x < tMinX) tMinX = x;
                        if (x > tMaxX) tMaxX = x;
                        if (y < tMinY) tMinY = y;
                        if (y > tMaxY) tMaxY = y;
                    }
                }
            }
            let bin48 = rawBin48;
            if (tMaxX >= tMinX) {
                const bw = tMaxX - tMinX + 1, bh = tMaxY - tMinY + 1;
                const targetX = Math.round((BMP_SIZE - bw) * 0.5);
                const targetY = Math.round((BMP_SIZE - bh) * 0.5);
                const sdx = targetX - tMinX, sdy = targetY - tMinY;
                if (sdx !== 0 || sdy !== 0) {
                    bin48 = new Uint8Array(BMP_SIZE * BMP_SIZE);
                    for (let y = tMinY; y <= tMaxY; y++) {
                        const ny = y + sdy;
                        if (ny < 0 || ny >= BMP_SIZE) continue;
                        for (let x = tMinX; x <= tMaxX; x++) {
                            const nx = x + sdx;
                            if (nx >= 0 && nx < BMP_SIZE && rawBin48[y * BMP_SIZE + x]) {
                                bin48[ny * BMP_SIZE + nx] = 1;
                            }
                        }
                    }
                }
            }
            const desc = computeFastDescriptors48(bin48);
            const meta = tokenMeta[t.token] || {
                token: t.token,
                entries: [],
                primaryEntry: { char: t.token, phoneticSub: '', name: t.token, labat: '-', mittermayer: '-', borger: '-' },
                allReadings: ''
            };

            compiledTemplates[validCount++] = {
                token: t.token,
                script: t.script || 'Sumerian',
                aspect: t.aspect || 1,
                wedges: t.wedges || { h: 0, v: 0, d: 0, a: 0, total: 0, isStar: false },
                bin48,
                grid16: desc.grid16,
                hog64: desc.hog64,
                proj: desc.proj,
                zone12: desc.zone12,
                inkRatio: desc.inkRatio,
                meta,
                _s2: null // Lazily populated on Stage-2 visit
            };
        }
        compiledTemplates.length = validCount;

        return {
            version: 1,
            bmpSize: BMP_SIZE,
            templates: compiledTemplates,
            tokenMeta
        };
    }

    function getTemplateStage2(tmpl) {
        if (tmpl._s2) return tmpl._s2;
        const s2 = computeStage2Maps(tmpl.bin48);
        const s24 = downsampleSoft24(s2.soft);
        const dtAll = computeChamfer48(tmpl.bin48);
        const dtH = computeChamfer48(s2.chH);
        const dtV = computeChamfer48(s2.chV);
        const dtDp = computeChamfer48(s2.chDp);
        const dtDm = computeChamfer48(s2.chDm);
        const ptsAll = [], ptsH = [], ptsV = [], ptsDp = [], ptsDm = [];
        for (let i = 0; i < BMP_SIZE * BMP_SIZE; i++) {
            if (tmpl.bin48[i]) ptsAll.push(i);
            if (s2.chH[i]) ptsH.push(i);
            if (s2.chV[i]) ptsV.push(i);
            if (s2.chDp[i]) ptsDp.push(i);
            if (s2.chDm[i]) ptsDm.push(i);
        }
        tmpl._s2 = {
            soft: s2.soft,
            softSq: s2.softSq,
            s24: s24.s24,
            s24Sq: s24.sq,
            dtAll, dtH, dtV, dtDp, dtDm,
            ptsAll: new Int32Array(ptsAll),
            ptsH: new Int32Array(ptsH),
            ptsV: new Int32Array(ptsV),
            ptsDp: new Int32Array(ptsDp),
            ptsDm: new Int32Array(ptsDm)
        };
        return tmpl._s2;
    }

    function dot(a, b) {
        let s = 0;
        for (let i = 0; i < a.length; i++) s += a[i] * b[i];
        return s;
    }

    function chamferAvgShifted(pts, dt, dx, dy) {
        const n = pts.length;
        if (n === 0) return 0;
        const S = BMP_SIZE;
        let sum = 0;
        for (let i = 0; i < n; i++) {
            const idx = pts[i];
            const x = (idx % S) + dx;
            const y = ((idx / S) | 0) + dy;
            if (x < 0 || x >= S || y < 0 || y >= S) {
                sum += 8;
            } else {
                sum += dt[y * S + x];
            }
        }
        return sum / n;
    }

    function softDiceShifted(qSoft, qSq, tSoft, tSq, dx, dy) {
        const S = BMP_SIZE;
        let prod = 0;
        for (let y = 0; y < S; y++) {
            const ty = y + dy;
            if (ty < 0 || ty >= S) continue;
            const qRow = y * S;
            const tRow = ty * S;
            for (let x = 0; x < S; x++) {
                const tx = x + dx;
                if (tx < 0 || tx >= S) continue;
                const qv = qSoft[qRow + x];
                if (qv > 0) prod += qv * tSoft[tRow + tx];
            }
        }
        const den = qSq + tSq;
        if (den <= 1e-6) return 0;
        const dice = (2 * prod) / den;
        const cosDen = Math.sqrt(qSq * tSq);
        const cos = cosDen > 1e-6 ? prod / cosDen : dice;
        return 0.64 * dice + 0.36 * cos;
    }

    function computeWedgeDiff(qw, tw, overrideWedges) {
        if (qw.isStar && tw.isStar) return 0;
        const ow = overrideWedges || {};
        const dh = ow.h === 'any' ? 0 : (ow.h === '5+' ? (tw.h >= 5 ? 0 : 5 - tw.h) : Math.abs(qw.h - tw.h));
        const dv = ow.v === 'any' ? 0 : (ow.v === '5+' ? (tw.v >= 5 ? 0 : 5 - tw.v) : Math.abs(qw.v - tw.v));
        const dd = ow.d === 'any' ? 0 : (ow.d === '5+' ? (tw.d >= 5 ? 0 : 5 - tw.d) : Math.abs(qw.d - tw.d));
        const da = ow.a === 'any' ? 0 : (ow.a === '5+' ? (tw.a >= 5 ? 0 : 5 - tw.a) : Math.abs(qw.a - tw.a));
        return dh + dv + dd + da;
    }

    function matchSign(queryInput, compiledIndex, opts) {
        if (!queryInput || !compiledIndex || !compiledIndex.templates) return [];
        const options = opts || {};
        const mode = options.mode || 'hybrid';
        const activeFont = options.activeFont || 'Sumerian';
        const limit = options.limit || (mode === 'wide' ? 48 : 30);

        // Normalize queryInput -> query feature bundle (skip heavy raster skeletonization when overrideWedges supplies counts)
        let qf = queryInput._isQueryFeatures ? queryInput : extractQueryFeatures(queryInput, options.width, options.height, options.overrideWedges);
        if (!qf) return [];

        const qWedges = options.overrideWedges ? {
            h: typeof options.overrideWedges.h === 'number' ? options.overrideWedges.h : qf.wedges.h,
            v: typeof options.overrideWedges.v === 'number' ? options.overrideWedges.v : qf.wedges.v,
            d: typeof options.overrideWedges.d === 'number' ? options.overrideWedges.d : qf.wedges.d,
            a: typeof options.overrideWedges.a === 'number' ? options.overrideWedges.a : qf.wedges.a,
            isStar: Boolean(options.overrideWedges.isStar !== undefined ? options.overrideWedges.isStar : qf.wedges.isStar)
        } : qf.wedges;

        const templates = compiledIndex.templates;
        const nT = templates.length;

        // Stage 1: Fast pruning across all templates (< 8 ms) with multi-variant tilt/stretch safety
        const stage1 = [];
        const qTotalW = qWedges.h + qWedges.v + qWedges.d + qWedges.a;
        const isBareSingleStroke = !options.overrideWedges && mode !== 'wide' && qTotalW === 1 &&
            (qWedges.h === 1 || qWedges.v === 1) && qf.inkRatio < 0.075 &&
            (qf.aspect > 8.5 || qf.aspect < 0.12);
        const variants = qf.soft24Variants || [];

        for (let i = 0; i < nT; i++) {
            const tmpl = templates[i];
            const wDiff = computeWedgeDiff(qWedges, tmpl.wedges, options.overrideWedges);

            if (mode === 'wedge_exact' && wDiff !== 0) continue;
            if (mode === 'wedge_flex' && wDiff > 1) continue;

            const simGrid0 = dot(qf.grid16, tmpl.grid16);
            const simHog0 = dot(qf.hog64, tmpl.hog64);
            let bestGH = 0.45 * simGrid0 + 0.55 * simHog0;
            let bestVi = 0;
            for (let vi = 1; vi < variants.length; vi++) {
                const vr = variants[vi];
                const gh = (0.45 * dot(vr.grid16, tmpl.grid16) + 0.55 * dot(vr.hog64, tmpl.hog64)) * 0.992;
                if (gh > bestGH) { bestGH = gh; bestVi = vi; }
            }
            const simProj = dot(qf.proj, tmpl.proj);
            const simZone = dot(qf.zone12, tmpl.zone12);

            const rawAspRatio = Math.max(qf.aspect, tmpl.aspect) / Math.max(0.15, Math.min(qf.aspect, tmpl.aspect));
            const aspRatio = (isBareSingleStroke && wDiff === 0) ? Math.min(rawAspRatio, 1.8) : rawAspRatio;
            const aspSim = Math.exp(-Math.max(0, aspRatio - 1.50) * 0.32);
            const inkSim = 1 - Math.min(1, Math.abs(qf.inkRatio - tmpl.inkRatio) * 1.5);

            const wDen = Math.max(2, qTotalW, tmpl.wedges.total);
            const wStructSim = (qWedges.isStar && tmpl.wedges.isStar) ? 1.0 : Math.max(0, 1 - wDiff / wDen);

            const visualFast = 0.78 * bestGH + 0.09 * simProj + 0.08 * simZone + 0.05 * aspSim;
            let fastScore = options.overrideWedges
                ? (0.92 * visualFast + 0.08 * wStructSim) * (0.97 + 0.03 * inkSim)
                : (mode === 'hybrid' || mode === 'wide')
                    ? visualFast * (0.98 + 0.02 * inkSim)
                    : (0.96 * visualFast + 0.04 * wStructSim) * (0.97 + 0.03 * inkSim);
            if (isBareSingleStroke) {
                if (wDiff === 0) fastScore += 0.14;
                else if (tmpl.wedges.total >= 3) fastScore -= 0.08;
            }

            stage1.push({ tmpl, fastScore, wDiff, simZone, simHog: Math.max(simHog0, bestGH), aspSim, wStructSim, bestVi });
        }

        if (stage1.length === 0) return [];

        stage1.sort((a, b) => b.fastScore - a.fastScore);

        // Select top K unique sign tokens (generous pool for Stage 2 re-ranking)
        const stage2Candidates = [];
        const tokenSeen = new Map();
        const maxStage2 = mode === 'wide' ? 320 : 280;
        const maxUniqueTokens = mode === 'wide' ? 250 : 230;

        for (let i = 0; i < stage1.length && stage2Candidates.length < maxStage2; i++) {
            const c = stage1[i];
            const cnt = tokenSeen.get(c.tmpl.token) || 0;
            if (cnt === 0 && tokenSeen.size >= maxUniqueTokens) continue;
            if (cnt < 2) {
                tokenSeen.set(c.tmpl.token, cnt + 1);
                stage2Candidates.push(c);
            }
        }

        // Stage 2: Multi-Variant 24x24 Soft Dice + Orientation-Channel Chamfer + Spatial Structural Fusion
        const shifts24 = [
            [0, 0], [-1, 0], [1, 0], [0, -1], [0, 1],
            [-2, 0], [2, 0], [0, -2], [0, 2],
            [-3, 0], [3, 0]
        ];

        const bestByToken = new Map();

        for (let i = 0; i < stage2Candidates.length; i++) {
            const cand = stage2Candidates[i];
            const tmpl = cand.tmpl;
            const ts2 = getTemplateStage2(tmpl);

            // Fast 24x24 shift alignment on primary and tilt/stretch/thickness variants
            let bestDx24 = 0, bestDy24 = 0;
            let bestDice = 0;
            let bestVar = variants[0];
            const v0 = variants[0];
            if (v0) {
                for (let si = 0; si < shifts24.length; si++) {
                    const dx = shifts24[si][0], dy = shifts24[si][1];
                    const dScore = softDice24Shifted(v0.s24, v0.sq, ts2.s24, ts2.s24Sq, dx, dy);
                    if (dScore > bestDice) {
                        bestDice = dScore;
                        bestDx24 = dx;
                        bestDy24 = dy;
                    }
                }
                // Always inspect Stage-1 winning variant, and scan remaining variants unless v0 is near-exact
                if (cand.bestVi > 0 && variants[cand.bestVi]) {
                    const vr = variants[cand.bestVi];
                    const varShifts = bestDice < 0.94
                        ? [[bestDx24, bestDy24], [0, 0], [-1, 0], [1, 0], [0, -1], [0, 1], [-2, 0], [2, 0], [0, -2], [0, 2]]
                        : [[0, 0], [bestDx24, bestDy24]];
                    for (let vsi = 0; vsi < varShifts.length; vsi++) {
                        const sdx = varShifts[vsi][0], sdy = varShifts[vsi][1];
                        const dv = softDice24Shifted(vr.s24, vr.sq, ts2.s24, ts2.s24Sq, sdx, sdy) * 0.997;
                        if (dv > bestDice) {
                            bestDice = dv;
                            bestDx24 = sdx;
                            bestDy24 = sdy;
                            bestVar = vr;
                        }
                    }
                }
                if (bestDice < 0.94) {
                    // Quick origin/bestShift check on remaining variants (0 extra shift loops)
                    for (let vi = 1; vi < variants.length; vi++) {
                        if (vi === cand.bestVi) continue;
                        const vr = variants[vi];
                        const d1 = softDice24Shifted(vr.s24, vr.sq, ts2.s24, ts2.s24Sq, bestDx24, bestDy24) * 0.997;
                        if (d1 > bestDice) {
                            bestDice = d1;
                            bestVar = vr;
                        }
                        if (bestDx24 !== 0 || bestDy24 !== 0) {
                            const d0 = softDice24Shifted(vr.s24, vr.sq, ts2.s24, ts2.s24Sq, 0, 0) * 0.997;
                            if (d0 > bestDice) {
                                bestDice = d0;
                                bestDx24 = 0;
                                bestDy24 = 0;
                                bestVar = vr;
                            }
                        }
                    }
                }
            }

            const bestDx = bestDx24 * 2;
            const bestDy = bestDy24 * 2;

            // Robust symmetric/asymmetric global Chamfer (tolerant to ±1 extra or missing stroke)
            const qUse = bestVar || qf;
            if (!qUse.dtH && qUse._m) {
                const m = qUse._m;
                qUse.dtH = computeChamfer48(m.chH);
                qUse.dtV = computeChamfer48(m.chV);
                qUse.dtDp = computeChamfer48(m.chDp);
                qUse.dtDm = computeChamfer48(m.chDm);
                const pH = [], pV = [], pDp = [], pDm = [];
                for (let k = 0; k < BMP_SIZE * BMP_SIZE; k++) {
                    if (m.chH[k]) pH.push(k);
                    if (m.chV[k]) pV.push(k);
                    if (m.chDp[k]) pDp.push(k);
                    if (m.chDm[k]) pDm.push(k);
                }
                qUse.ptsH = new Int32Array(pH);
                qUse.ptsV = new Int32Array(pV);
                qUse.ptsDp = new Int32Array(pDp);
                qUse.ptsDm = new Int32Array(pDm);
            }
            const cQT = chamferAvgShifted(qUse.ptsAll, ts2.dtAll, bestDx, bestDy);
            const cTQ = chamferAvgShifted(tmpl.bin48 ? ts2.ptsAll : [], qUse.dtAll, -bestDx, -bestDy);
            const globalChamfer = 0.58 * (0.5 * (cQT + cTQ)) + 0.42 * Math.min(cQT, cTQ);
            const globalChamferSim = Math.exp(-globalChamfer * 0.36);

            // Symmetric 4-Orientation-Channel Chamfer using the best-aligned variant
            const chSym = (qPts, tDt, tPts, qDt) => {
                const qn = qPts.length, tn = tPts.length;
                if (qn === 0 && tn === 0) return 0;
                const d1 = qn > 0 ? chamferAvgShifted(qPts, tDt, bestDx, bestDy) : 0;
                const d2 = tn > 0 ? chamferAvgShifted(tPts, qDt, -bestDx, -bestDy) : 0;
                if (qn > 0 && tn > 0) return 0.7 * ((d1 * qn + d2 * tn) / (qn + tn)) + 0.3 * Math.min(d1, d2);
                return (d1 * qn + d2 * tn) / Math.max(1, qn + tn);
            };
            const oH = chSym(qUse.ptsH, ts2.dtH, ts2.ptsH, qUse.dtH);
            const oV = chSym(qUse.ptsV, ts2.dtV, ts2.ptsV, qUse.dtV);
            const oDp = chSym(qUse.ptsDp, ts2.dtDp, ts2.ptsDp, qUse.dtDp);
            const oDm = chSym(qUse.ptsDm, ts2.dtDm, ts2.ptsDm, qUse.dtDm);
            const orientChamfer = (
                oH * (qUse.ptsH.length + ts2.ptsH.length) +
                oV * (qUse.ptsV.length + ts2.ptsV.length) +
                oDp * (qUse.ptsDp.length + ts2.ptsDp.length) +
                oDm * (qUse.ptsDm.length + ts2.ptsDm.length)
            ) / Math.max(1, qUse.ptsH.length + ts2.ptsH.length + qUse.ptsV.length + ts2.ptsV.length +
                qUse.ptsDp.length + ts2.ptsDp.length + qUse.ptsDm.length + ts2.ptsDm.length);
            const orientChamferSim = Math.exp(-orientChamfer * 0.24);

            const bestVarHog = (bestVar && bestVar !== variants[0] && bestVar.hog64)
                ? Math.max(cand.simHog, dot(bestVar.hog64, tmpl.hog64))
                : cand.simHog;
            const visualScore = clamp(
                0.41 * bestDice +
                0.27 * globalChamferSim +
                0.17 * orientChamferSim +
                0.15 * (0.60 * bestVarHog + 0.40 * cand.simZone),
                0, 1
            );

            // Spatial + Wedge Structural Score (trust explicit overrideWedges or wedge modes strongly;
            // on unguided raster 'hybrid', rely mainly on spatial 3x3 orientation zone so merged/dilated strokes aren't over-penalized)
            const wBonus = (qWedges.isStar && tmpl.wedges.isStar)
                ? 1.0
                : Math.exp(-cand.wDiff * ((options.overrideWedges || mode !== 'hybrid') ? 0.32 : 0.16));
            const structuralScore = (options.overrideWedges || mode === 'wedge_flex' || mode === 'wedge_exact')
                ? clamp(0.65 * wBonus + 0.35 * cand.simZone, 0, 1)
                : clamp(0.04 * wBonus + 0.96 * cand.simZone, 0, 1);

            let finalScore;
            if (mode === 'wedge_exact') {
                finalScore = 0.85 * visualScore + 0.15 * cand.aspSim;
            } else if (mode === 'wedge_flex') {
                finalScore = 0.76 * visualScore + 0.18 * structuralScore + 0.06 * cand.aspSim;
            } else {
                finalScore = 0.83 * visualScore + 0.12 * structuralScore + 0.05 * cand.aspSim;
            }
            if (isBareSingleStroke) {
                if (cand.wDiff === 0) finalScore = Math.min(1, finalScore + 0.14);
                else if (tmpl.wedges.total >= 3) finalScore = Math.max(0, finalScore - 0.10);
            }

            // Slight tie-breaker for activeFont so identical scores prefer user's selected script
            const sortKey = finalScore + (tmpl.script === activeFont ? 0.004 : 0);

            const prev = bestByToken.get(tmpl.token);
            if (!prev || sortKey > prev._sortKey) {
                bestByToken.set(tmpl.token, {
                    token: tmpl.token,
                    entries: tmpl.meta.entries,
                    primaryEntry: tmpl.meta.primaryEntry,
                    score: Number(finalScore.toFixed(4)),
                    visualScore: Number(visualScore.toFixed(4)),
                    structuralScore: Number(structuralScore.toFixed(4)),
                    matchedFont: tmpl.script,
                    wedges: tmpl.wedges,
                    allReadings: tmpl.meta.allReadings,
                    totalDiff: cand.wDiff,
                    _sortKey: sortKey
                });
            }
        }

        const results = Array.from(bestByToken.values());
        results.sort((a, b) => b._sortKey - a._sortKey);
        return results.slice(0, limit).map(r => {
            delete r._sortKey;
            return r;
        });
    }

    return {
        preprocessImage,
        segmentSigns,
        deskewROI,
        analyzeWedgesFromBinary,
        analyzeWedgesFromObjects,
        reconstructObjectsFromWedges,
        buildRuntimeIndex,
        extractQueryFeatures,
        matchSign,
        // Expose helper utilities useful for testing/scripts
        _utils: {
            wrapAngle,
            normalizeBinaryToSquare,
            decodeBase64Bits
        }
    };
}));
