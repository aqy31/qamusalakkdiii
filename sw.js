const CACHE_NAME = 'labat-mittermayer-offline-v90';
const PAGES_CACHE = 'labat-book-pages-v1';

const CRITICAL_ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./ar-features.js",
  "./cuneiform-templates.js",
  "./cuneiform-engine.js",
  "./vendor/heic2any/heic2any.min.js",
  "./Sumerian.ttf",
  "./Babylonian.ttf",
  "./Assyrian.ttf",
  "./fonts/local-fonts.css",
  "./vendor/leaflet/leaflet.css",
  "./vendor/leaflet/leaflet.js",
  "./vendor/leaflet/images/layers.png",
  "./vendor/leaflet/images/layers-2x.png",
  "./vendor/leaflet/images/marker-icon.png",
  "./vendor/leaflet/images/marker-icon-2x.png",
  "./vendor/leaflet/images/marker-shadow.png",
  "./icons/apple-touch-icon.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./fonts/amiri_normal_400_arabic_202e96cd72.woff2",
  "./fonts/amiri_normal_400_latin-ext_5ed9bd83f2.woff2",
  "./fonts/amiri_normal_400_latin_967a6925cf.woff2",
  "./fonts/amiri_normal_700_arabic_b2ed812649.woff2",
  "./fonts/amiri_normal_700_latin-ext_0bf419550c.woff2",
  "./fonts/amiri_normal_700_latin_64a948bf1b.woff2",
  "./fonts/cardo_italic_400_latin-ext_09a7ebef7c.woff2",
  "./fonts/cardo_italic_400_latin_22a37992c4.woff2",
  "./fonts/cardo_normal_400_latin-ext_17d58d5ec2.woff2",
  "./fonts/cardo_normal_400_latin_1f0212bf69.woff2",
  "./fonts/cardo_normal_700_latin-ext_7fc1b43f08.woff2",
  "./fonts/cardo_normal_700_latin_441a219f36.woff2",
  "./fonts/eb_garamond_italic_400_latin-ext_7a37b9801e.woff2",
  "./fonts/eb_garamond_italic_400_latin_bc5f3a06f1.woff2",
  "./fonts/eb_garamond_normal_400_latin-ext_0a46bdfa53.woff2",
  "./fonts/eb_garamond_normal_400_latin_0652b7dc83.woff2",
  "./fonts/inter_normal_300_latin-ext_8db9850098.woff2",
  "./fonts/inter_normal_300_latin_85f3b60b79.woff2",
  "./fonts/noto_sans_cuneiform_normal_400_cuneiform_9f9e496ca6.woff2",
  "./fonts/noto_sans_cuneiform_normal_400_latin-ext_73f5fd883b.woff2",
  "./fonts/noto_sans_cuneiform_normal_400_latin_bb46faa85f.woff2",
  "./fonts/scheherazade_new_normal_400_arabic_843aa1a263.woff2",
  "./fonts/scheherazade_new_normal_400_latin-ext_32745629cd.woff2",
  "./fonts/scheherazade_new_normal_400_latin_a61a6b65c4.woff2",
  "./fonts/scheherazade_new_normal_700_arabic_a41f807354.woff2",
  "./fonts/scheherazade_new_normal_700_latin-ext_b1be611c7b.woff2",
  "./fonts/scheherazade_new_normal_700_latin_7351dca7e2.woff2"
];

const IMAGE_ASSETS = [
  "./images/1.png",
  "./images/100.png",
  "./images/109.png",
  "./images/141.png",
  "./images/144.png",
  "./images/151.png",
  "./images/195.png",
  "./images/297.png",
  "./images/307.png",
  "./images/308.png",
  "./images/343.png",
  "./images/366.png",
  "./images/396.png",
  "./images/399.png",
  "./images/411.png",
  "./images/480.png",
  "./images/560.png",
  "./images/579-1.png",
  "./images/579-2.png",
  "./images/579-3.png",
  "./images/logo_college.jpg",
  "./images/logo_college_gold.png",
  "./images/logo_mosul.jpg",
  "./images/logo_mosul_gold.png"
];

const MAP_TILE_ASSETS = ["./tiles/4/10/6.jpg", "./tiles/4/9/6.jpg", "./tiles/5/18/12.jpg", "./tiles/5/18/13.jpg", "./tiles/5/19/12.jpg", "./tiles/5/19/13.jpg", "./tiles/5/20/12.jpg", "./tiles/5/20/13.jpg", "./tiles/5/21/12.jpg", "./tiles/5/21/13.jpg", "./tiles/6/37/24.jpg", "./tiles/6/37/25.jpg", "./tiles/6/37/26.jpg", "./tiles/6/37/27.jpg", "./tiles/6/38/24.jpg", "./tiles/6/38/25.jpg", "./tiles/6/38/26.jpg", "./tiles/6/38/27.jpg", "./tiles/6/39/24.jpg", "./tiles/6/39/25.jpg", "./tiles/6/39/26.jpg", "./tiles/6/39/27.jpg", "./tiles/6/40/24.jpg", "./tiles/6/40/25.jpg", "./tiles/6/40/26.jpg", "./tiles/6/40/27.jpg", "./tiles/6/41/24.jpg", "./tiles/6/41/25.jpg", "./tiles/6/41/26.jpg", "./tiles/6/41/27.jpg", "./tiles/6/42/24.jpg", "./tiles/6/42/25.jpg", "./tiles/6/42/26.jpg", "./tiles/6/42/27.jpg", "./tiles/7/75/48.jpg", "./tiles/7/75/49.jpg", "./tiles/7/75/50.jpg", "./tiles/7/75/51.jpg", "./tiles/7/75/52.jpg", "./tiles/7/75/53.jpg", "./tiles/7/75/54.jpg", "./tiles/7/75/55.jpg", "./tiles/7/76/48.jpg", "./tiles/7/76/49.jpg", "./tiles/7/76/50.jpg", "./tiles/7/76/51.jpg", "./tiles/7/76/52.jpg", "./tiles/7/76/53.jpg", "./tiles/7/76/54.jpg", "./tiles/7/76/55.jpg", "./tiles/7/77/48.jpg", "./tiles/7/77/49.jpg", "./tiles/7/77/50.jpg", "./tiles/7/77/51.jpg", "./tiles/7/77/52.jpg", "./tiles/7/77/53.jpg", "./tiles/7/77/54.jpg", "./tiles/7/77/55.jpg", "./tiles/7/78/48.jpg", "./tiles/7/78/49.jpg", "./tiles/7/78/50.jpg", "./tiles/7/78/51.jpg", "./tiles/7/78/52.jpg", "./tiles/7/78/53.jpg", "./tiles/7/78/54.jpg", "./tiles/7/78/55.jpg", "./tiles/7/79/48.jpg", "./tiles/7/79/49.jpg", "./tiles/7/79/50.jpg", "./tiles/7/79/51.jpg", "./tiles/7/79/52.jpg", "./tiles/7/79/53.jpg", "./tiles/7/79/54.jpg", "./tiles/7/79/55.jpg", "./tiles/7/80/48.jpg", "./tiles/7/80/49.jpg", "./tiles/7/80/50.jpg", "./tiles/7/80/51.jpg", "./tiles/7/80/52.jpg", "./tiles/7/80/53.jpg", "./tiles/7/80/54.jpg", "./tiles/7/80/55.jpg", "./tiles/7/81/48.jpg", "./tiles/7/81/49.jpg", "./tiles/7/81/50.jpg", "./tiles/7/81/51.jpg", "./tiles/7/81/52.jpg", "./tiles/7/81/53.jpg", "./tiles/7/81/54.jpg", "./tiles/7/81/55.jpg", "./tiles/7/82/48.jpg", "./tiles/7/82/49.jpg", "./tiles/7/82/50.jpg", "./tiles/7/82/51.jpg", "./tiles/7/82/52.jpg", "./tiles/7/82/53.jpg", "./tiles/7/82/54.jpg", "./tiles/7/82/55.jpg", "./tiles/7/83/48.jpg", "./tiles/7/83/49.jpg", "./tiles/7/83/50.jpg", "./tiles/7/83/51.jpg", "./tiles/7/83/52.jpg", "./tiles/7/83/53.jpg", "./tiles/7/83/54.jpg", "./tiles/7/83/55.jpg", "./tiles/7/84/48.jpg", "./tiles/7/84/49.jpg", "./tiles/7/84/50.jpg", "./tiles/7/84/51.jpg", "./tiles/7/84/52.jpg", "./tiles/7/84/53.jpg", "./tiles/7/84/54.jpg", "./tiles/7/84/55.jpg", "./tiles/8/155/100.jpg", "./tiles/8/155/101.jpg", "./tiles/8/155/102.jpg", "./tiles/8/155/103.jpg", "./tiles/8/155/104.jpg", "./tiles/8/155/105.jpg", "./tiles/8/155/106.jpg", "./tiles/8/155/99.jpg", "./tiles/8/156/100.jpg", "./tiles/8/156/101.jpg", "./tiles/8/156/102.jpg", "./tiles/8/156/103.jpg", "./tiles/8/156/104.jpg", "./tiles/8/156/105.jpg", "./tiles/8/156/106.jpg", "./tiles/8/156/99.jpg", "./tiles/8/157/100.jpg", "./tiles/8/157/101.jpg", "./tiles/8/157/102.jpg", "./tiles/8/157/103.jpg", "./tiles/8/157/104.jpg", "./tiles/8/157/105.jpg", "./tiles/8/157/106.jpg", "./tiles/8/157/99.jpg", "./tiles/8/158/100.jpg", "./tiles/8/158/101.jpg", "./tiles/8/158/102.jpg", "./tiles/8/158/103.jpg", "./tiles/8/158/104.jpg", "./tiles/8/158/105.jpg", "./tiles/8/158/106.jpg", "./tiles/8/158/99.jpg", "./tiles/8/159/100.jpg", "./tiles/8/159/101.jpg", "./tiles/8/159/102.jpg", "./tiles/8/159/103.jpg", "./tiles/8/159/104.jpg", "./tiles/8/159/105.jpg", "./tiles/8/159/106.jpg", "./tiles/8/159/99.jpg", "./tiles/8/160/100.jpg", "./tiles/8/160/101.jpg", "./tiles/8/160/102.jpg", "./tiles/8/160/103.jpg", "./tiles/8/160/104.jpg", "./tiles/8/160/105.jpg", "./tiles/8/160/106.jpg", "./tiles/8/160/99.jpg", "./tiles/8/161/100.jpg", "./tiles/8/161/101.jpg", "./tiles/8/161/102.jpg", "./tiles/8/161/103.jpg", "./tiles/8/161/104.jpg", "./tiles/8/161/105.jpg", "./tiles/8/161/106.jpg", "./tiles/8/161/99.jpg", "./tiles/8/162/100.jpg", "./tiles/8/162/101.jpg", "./tiles/8/162/102.jpg", "./tiles/8/162/103.jpg", "./tiles/8/162/104.jpg", "./tiles/8/162/105.jpg", "./tiles/8/162/106.jpg", "./tiles/8/162/99.jpg"];

const BOOK_PAGE_ASSETS = ["./pages_cities/297.webp", "./pages_cities/298.webp", "./pages_cities/299.webp", "./pages_l/100.webp", "./pages_l/101.webp", "./pages_l/102.webp", "./pages_l/103.webp", "./pages_l/104.webp", "./pages_l/105.webp", "./pages_l/106.webp", "./pages_l/107.webp", "./pages_l/108.webp", "./pages_l/109.webp", "./pages_l/110.webp", "./pages_l/111.webp", "./pages_l/112.webp", "./pages_l/113.webp", "./pages_l/114.webp", "./pages_l/115.webp", "./pages_l/116.webp", "./pages_l/117.webp", "./pages_l/118.webp", "./pages_l/119.webp", "./pages_l/120.webp", "./pages_l/121.webp", "./pages_l/122.webp", "./pages_l/123.webp", "./pages_l/124.webp", "./pages_l/125.webp", "./pages_l/126.webp", "./pages_l/127.webp", "./pages_l/128.webp", "./pages_l/129.webp", "./pages_l/130.webp", "./pages_l/131.webp", "./pages_l/132.webp", "./pages_l/133.webp", "./pages_l/134.webp", "./pages_l/135.webp", "./pages_l/136.webp", "./pages_l/137.webp", "./pages_l/138.webp", "./pages_l/139.webp", "./pages_l/140.webp", "./pages_l/141.webp", "./pages_l/142.webp", "./pages_l/143.webp", "./pages_l/144.webp", "./pages_l/145.webp", "./pages_l/146.webp", "./pages_l/147.webp", "./pages_l/148.webp", "./pages_l/149.webp", "./pages_l/150.webp", "./pages_l/151.webp", "./pages_l/152.webp", "./pages_l/153.webp", "./pages_l/154.webp", "./pages_l/155.webp", "./pages_l/156.webp", "./pages_l/157.webp", "./pages_l/158.webp", "./pages_l/159.webp", "./pages_l/160.webp", "./pages_l/161.webp", "./pages_l/162.webp", "./pages_l/163.webp", "./pages_l/164.webp", "./pages_l/165.webp", "./pages_l/166.webp", "./pages_l/51.webp", "./pages_l/52.webp", "./pages_l/53.webp", "./pages_l/54.webp", "./pages_l/55.webp", "./pages_l/56.webp", "./pages_l/57.webp", "./pages_l/58.webp", "./pages_l/59.webp", "./pages_l/60.webp", "./pages_l/61.webp", "./pages_l/62.webp", "./pages_l/63.webp", "./pages_l/64.webp", "./pages_l/65.webp", "./pages_l/66.webp", "./pages_l/67.webp", "./pages_l/68.webp", "./pages_l/69.webp", "./pages_l/70.webp", "./pages_l/71.webp", "./pages_l/72.webp", "./pages_l/73.webp", "./pages_l/74.webp", "./pages_l/75.webp", "./pages_l/76.webp", "./pages_l/77.webp", "./pages_l/78.webp", "./pages_l/79.webp", "./pages_l/80.webp", "./pages_l/81.webp", "./pages_l/82.webp", "./pages_l/83.webp", "./pages_l/84.webp", "./pages_l/85.webp", "./pages_l/86.webp", "./pages_l/87.webp", "./pages_l/88.webp", "./pages_l/89.webp", "./pages_l/90.webp", "./pages_l/91.webp", "./pages_l/92.webp", "./pages_l/93.webp", "./pages_l/94.webp", "./pages_l/95.webp", "./pages_l/96.webp", "./pages_l/97.webp", "./pages_l/98.webp", "./pages_l/99.webp", "./pages_m/100.webp", "./pages_m/101.webp", "./pages_m/102.webp", "./pages_m/103.webp", "./pages_m/104.webp", "./pages_m/105.webp", "./pages_m/106.webp", "./pages_m/107.webp", "./pages_m/108.webp", "./pages_m/109.webp", "./pages_m/110.webp", "./pages_m/111.webp", "./pages_m/112.webp", "./pages_m/113.webp", "./pages_m/114.webp", "./pages_m/115.webp", "./pages_m/116.webp", "./pages_m/117.webp", "./pages_m/118.webp", "./pages_m/119.webp", "./pages_m/120.webp", "./pages_m/121.webp", "./pages_m/122.webp", "./pages_m/123.webp", "./pages_m/124.webp", "./pages_m/125.webp", "./pages_m/126.webp", "./pages_m/127.webp", "./pages_m/128.webp", "./pages_m/129.webp", "./pages_m/130.webp", "./pages_m/131.webp", "./pages_m/132.webp", "./pages_m/133.webp", "./pages_m/134.webp", "./pages_m/135.webp", "./pages_m/136.webp", "./pages_m/137.webp", "./pages_m/138.webp", "./pages_m/139.webp", "./pages_m/14.webp", "./pages_m/140.webp", "./pages_m/141.webp", "./pages_m/142.webp", "./pages_m/143.webp", "./pages_m/144.webp", "./pages_m/145.webp", "./pages_m/146.webp", "./pages_m/147.webp", "./pages_m/148.webp", "./pages_m/149.webp", "./pages_m/15.webp", "./pages_m/150.webp", "./pages_m/151.webp", "./pages_m/152.webp", "./pages_m/153.webp", "./pages_m/154.webp", "./pages_m/155.webp", "./pages_m/156.webp", "./pages_m/157.webp", "./pages_m/158.webp", "./pages_m/159.webp", "./pages_m/16.webp", "./pages_m/160.webp", "./pages_m/161.webp", "./pages_m/162.webp", "./pages_m/163.webp", "./pages_m/164.webp", "./pages_m/165.webp", "./pages_m/166.webp", "./pages_m/167.webp", "./pages_m/168.webp", "./pages_m/169.webp", "./pages_m/17.webp", "./pages_m/170.webp", "./pages_m/171.webp", "./pages_m/172.webp", "./pages_m/173.webp", "./pages_m/174.webp", "./pages_m/175.webp", "./pages_m/176.webp", "./pages_m/177.webp", "./pages_m/178.webp", "./pages_m/179.webp", "./pages_m/18.webp", "./pages_m/180.webp", "./pages_m/181.webp", "./pages_m/182.webp", "./pages_m/183.webp", "./pages_m/184.webp", "./pages_m/185.webp", "./pages_m/186.webp", "./pages_m/187.webp", "./pages_m/188.webp", "./pages_m/189.webp", "./pages_m/19.webp", "./pages_m/190.webp", "./pages_m/191.webp", "./pages_m/192.webp", "./pages_m/193.webp", "./pages_m/194.webp", "./pages_m/195.webp", "./pages_m/196.webp", "./pages_m/197.webp", "./pages_m/198.webp", "./pages_m/199.webp", "./pages_m/20.webp", "./pages_m/200.webp", "./pages_m/201.webp", "./pages_m/202.webp", "./pages_m/203.webp", "./pages_m/204.webp", "./pages_m/205.webp", "./pages_m/21.webp", "./pages_m/22.webp", "./pages_m/23.webp", "./pages_m/24.webp", "./pages_m/25.webp", "./pages_m/26.webp", "./pages_m/27.webp", "./pages_m/28.webp", "./pages_m/29.webp", "./pages_m/30.webp", "./pages_m/31.webp", "./pages_m/32.webp", "./pages_m/33.webp", "./pages_m/34.webp", "./pages_m/35.webp", "./pages_m/36.webp", "./pages_m/37.webp", "./pages_m/38.webp", "./pages_m/39.webp", "./pages_m/40.webp", "./pages_m/41.webp", "./pages_m/42.webp", "./pages_m/43.webp", "./pages_m/44.webp", "./pages_m/45.webp", "./pages_m/46.webp", "./pages_m/47.webp", "./pages_m/48.webp", "./pages_m/49.webp", "./pages_m/50.webp", "./pages_m/51.webp", "./pages_m/52.webp", "./pages_m/53.webp", "./pages_m/54.webp", "./pages_m/55.webp", "./pages_m/56.webp", "./pages_m/57.webp", "./pages_m/58.webp", "./pages_m/59.webp", "./pages_m/60.webp", "./pages_m/61.webp", "./pages_m/62.webp", "./pages_m/63.webp", "./pages_m/64.webp", "./pages_m/65.webp", "./pages_m/66.webp", "./pages_m/67.webp", "./pages_m/68.webp", "./pages_m/69.webp", "./pages_m/70.webp", "./pages_m/71.webp", "./pages_m/72.webp", "./pages_m/73.webp", "./pages_m/74.webp", "./pages_m/75.webp", "./pages_m/76.webp", "./pages_m/77.webp", "./pages_m/78.webp", "./pages_m/79.webp", "./pages_m/80.webp", "./pages_m/81.webp", "./pages_m/82.webp", "./pages_m/83.webp", "./pages_m/84.webp", "./pages_m/85.webp", "./pages_m/86.webp", "./pages_m/87.webp", "./pages_m/88.webp", "./pages_m/89.webp", "./pages_m/90.webp", "./pages_m/91.webp", "./pages_m/92.webp", "./pages_m/93.webp", "./pages_m/94.webp", "./pages_m/95.webp", "./pages_m/96.webp", "./pages_m/97.webp", "./pages_m/98.webp", "./pages_m/99.webp", "./pages_b/1.webp", "./pages_b/10.webp", "./pages_b/100.webp", "./pages_b/101.webp", "./pages_b/102.webp", "./pages_b/103.webp", "./pages_b/104.webp", "./pages_b/105.webp", "./pages_b/106.webp", "./pages_b/107.webp", "./pages_b/108.webp", "./pages_b/109.webp", "./pages_b/11.webp", "./pages_b/110.webp", "./pages_b/111.webp", "./pages_b/112.webp", "./pages_b/113.webp", "./pages_b/114.webp", "./pages_b/115.webp", "./pages_b/116.webp", "./pages_b/117.webp", "./pages_b/118.webp", "./pages_b/119.webp", "./pages_b/12.webp", "./pages_b/120.webp", "./pages_b/121.webp", "./pages_b/122.webp", "./pages_b/123.webp", "./pages_b/124.webp", "./pages_b/125.webp", "./pages_b/126.webp", "./pages_b/127.webp", "./pages_b/128.webp", "./pages_b/129.webp", "./pages_b/13.webp", "./pages_b/130.webp", "./pages_b/131.webp", "./pages_b/132.webp", "./pages_b/133.webp", "./pages_b/134.webp", "./pages_b/135.webp", "./pages_b/136.webp", "./pages_b/137.webp", "./pages_b/138.webp", "./pages_b/139.webp", "./pages_b/14.webp", "./pages_b/140.webp", "./pages_b/141.webp", "./pages_b/142.webp", "./pages_b/143.webp", "./pages_b/144.webp", "./pages_b/145.webp", "./pages_b/146.webp", "./pages_b/147.webp", "./pages_b/148.webp", "./pages_b/149.webp", "./pages_b/15.webp", "./pages_b/150.webp", "./pages_b/151.webp", "./pages_b/152.webp", "./pages_b/153.webp", "./pages_b/154.webp", "./pages_b/155.webp", "./pages_b/156.webp", "./pages_b/157.webp", "./pages_b/158.webp", "./pages_b/159.webp", "./pages_b/16.webp", "./pages_b/160.webp", "./pages_b/161.webp", "./pages_b/162.webp", "./pages_b/163.webp", "./pages_b/164.webp", "./pages_b/165.webp", "./pages_b/166.webp", "./pages_b/167.webp", "./pages_b/168.webp", "./pages_b/169.webp", "./pages_b/17.webp", "./pages_b/170.webp", "./pages_b/171.webp", "./pages_b/172.webp", "./pages_b/173.webp", "./pages_b/174.webp", "./pages_b/175.webp", "./pages_b/176.webp", "./pages_b/177.webp", "./pages_b/178.webp", "./pages_b/179.webp", "./pages_b/18.webp", "./pages_b/180.webp", "./pages_b/181.webp", "./pages_b/182.webp", "./pages_b/183.webp", "./pages_b/184.webp", "./pages_b/185.webp", "./pages_b/186.webp", "./pages_b/187.webp", "./pages_b/188.webp", "./pages_b/189.webp", "./pages_b/19.webp", "./pages_b/190.webp", "./pages_b/191.webp", "./pages_b/192.webp", "./pages_b/193.webp", "./pages_b/194.webp", "./pages_b/195.webp", "./pages_b/196.webp", "./pages_b/197.webp", "./pages_b/198.webp", "./pages_b/199.webp", "./pages_b/2.webp", "./pages_b/20.webp", "./pages_b/200.webp", "./pages_b/201.webp", "./pages_b/202.webp", "./pages_b/203.webp", "./pages_b/204.webp", "./pages_b/205.webp", "./pages_b/206.webp", "./pages_b/207.webp", "./pages_b/208.webp", "./pages_b/209.webp", "./pages_b/21.webp", "./pages_b/210.webp", "./pages_b/211.webp", "./pages_b/212.webp", "./pages_b/22.webp", "./pages_b/23.webp", "./pages_b/24.webp", "./pages_b/25.webp", "./pages_b/26.webp", "./pages_b/27.webp", "./pages_b/28.webp", "./pages_b/29.webp", "./pages_b/3.webp", "./pages_b/30.webp", "./pages_b/31.webp", "./pages_b/32.webp", "./pages_b/33.webp", "./pages_b/34.webp", "./pages_b/35.webp", "./pages_b/36.webp", "./pages_b/37.webp", "./pages_b/38.webp", "./pages_b/39.webp", "./pages_b/4.webp", "./pages_b/40.webp", "./pages_b/41.webp", "./pages_b/42.webp", "./pages_b/43.webp", "./pages_b/44.webp", "./pages_b/45.webp", "./pages_b/46.webp", "./pages_b/47.webp", "./pages_b/48.webp", "./pages_b/49.webp", "./pages_b/5.webp", "./pages_b/50.webp", "./pages_b/51.webp", "./pages_b/52.webp", "./pages_b/53.webp", "./pages_b/54.webp", "./pages_b/55.webp", "./pages_b/56.webp", "./pages_b/57.webp", "./pages_b/58.webp", "./pages_b/59.webp", "./pages_b/6.webp", "./pages_b/60.webp", "./pages_b/61.webp", "./pages_b/62.webp", "./pages_b/63.webp", "./pages_b/64.webp", "./pages_b/65.webp", "./pages_b/66.webp", "./pages_b/67.webp", "./pages_b/68.webp", "./pages_b/69.webp", "./pages_b/7.webp", "./pages_b/70.webp", "./pages_b/71.webp", "./pages_b/72.webp", "./pages_b/73.webp", "./pages_b/74.webp", "./pages_b/75.webp", "./pages_b/76.webp", "./pages_b/77.webp", "./pages_b/78.webp", "./pages_b/79.webp", "./pages_b/8.webp", "./pages_b/80.webp", "./pages_b/81.webp", "./pages_b/82.webp", "./pages_b/83.webp", "./pages_b/84.webp", "./pages_b/85.webp", "./pages_b/86.webp", "./pages_b/87.webp", "./pages_b/88.webp", "./pages_b/89.webp", "./pages_b/9.webp", "./pages_b/90.webp", "./pages_b/91.webp", "./pages_b/92.webp", "./pages_b/93.webp", "./pages_b/94.webp", "./pages_b/95.webp", "./pages_b/96.webp", "./pages_b/97.webp", "./pages_b/98.webp", "./pages_b/99.webp", "./pages_intros/b_cover.webp", "./pages_intros/b_intro_1.webp", "./pages_intros/b_intro_2.webp", "./pages_intros/l_cover.webp", "./pages_intros/l_intro_1.webp", "./pages_intros/l_intro_2.webp", "./pages_intros/l_intro_3.webp", "./pages_intros/l_intro_4.webp", "./pages_intros/l_intro_5.webp", "./pages_intros/l_intro_6.webp", "./pages_intros/m_cover.webp", "./pages_intros/m_intro_1.webp", "./pages_intros/m_intro_2.webp", "./pages_intros/m_intro_3.webp", "./pages_intros/m_intro_4.webp", "./pages_intros/m_intro_5.webp"];

function fetchWithTimeout(request, ms) {
  if (typeof AbortController === 'undefined') {
    return fetch(request);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return fetch(request, { signal: controller.signal }).finally(() => clearTimeout(timer));
}

function isStaticAsset(pathname) {
  return (
    /\/(fonts|images|icons|vendor|tiles|pages_l|pages_m|pages_b|pages_cities|pages_intros)\//i.test(pathname) ||
    /\.(ttf|otf|woff2?|png|jpe?g|webp|svg|gif|ico)$/i.test(pathname)
  );
}

async function cacheInBatches(cache, urls, batchSize) {
  for (let i = 0; i < urls.length; i += batchSize) {
    const slice = urls.slice(i, i + batchSize);
    await Promise.allSettled(
      slice.map(async (url) => {
        const hit = await cache.match(url, { ignoreSearch: true });
        if (!hit) {
          try {
            await cache.add(url);
          } catch (_) {}
        }
      })
    );
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cacheInBatches(cache, CRITICAL_ASSETS, 8);
      await cacheInBatches(cache, IMAGE_ASSETS, 6);
      await cacheInBatches(cache, MAP_TILE_ASSETS, 12);
    }).then(() => self.skipWaiting())
  );
});

function isBookPage(pathname) {
  return /\/(pages_l|pages_m|pages_b|pages_cities|pages_intros)\//i.test(pathname);
}

let _pagesCacheRunning = false;

async function cacheBookPagesWithProgress() {
  if (_pagesCacheRunning) return;
  _pagesCacheRunning = true;
  try {
    const cache = await caches.open(PAGES_CACHE);
    const total = BOOK_PAGE_ASSETS.length;
    let done = 0;
    const missing = [];

    // Fast check which pages are already permanently cached
    const existingKeys = await cache.keys();
    const existingSet = new Set(existingKeys.map((r) => new URL(r.url).pathname));
    const scopePath = new URL(self.registration.scope).pathname.replace(/\/$/, '');

    for (const url of BOOK_PAGE_ASSETS) {
      const fullPath = scopePath + url.replace(/^\./, '');
      if (existingSet.has(fullPath)) {
        done++;
      } else {
        missing.push(url);
      }
    }

    const broadcast = async () => {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const c of clients) {
        c.postMessage({ type: 'BOOK_PAGES_PROGRESS', done, total });
      }
    };

    await broadcast();
    if (!missing.length) return;

    const batchSize = 8;
    for (let i = 0; i < missing.length; i += batchSize) {
      const slice = missing.slice(i, i + batchSize);
      await Promise.allSettled(
        slice.map(async (url) => {
          try {
            const resp = await fetch(url);
            if (resp && resp.ok) {
              await cache.put(url, resp);
            }
          } catch (_) {}
          done++;
        })
      );
      await broadcast();
    }
  } finally {
    _pagesCacheRunning = false;
  }
}

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'CACHE_BOOK_PAGES') {
    event.waitUntil(cacheBookPagesWithProgress());
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          // NEVER delete PAGES_CACHE during code/UI updates so book pages stay offline forever
          .filter((key) => key !== CACHE_NAME && key !== PAGES_CACHE)
          .map((key) => caches.delete(key))
      )
    ).then(async () => {
      await self.clients.claim();
    })
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const req = event.request;
  const url = new URL(req.url);
  const isNav = req.mode === 'navigate' || req.destination === 'document';

  // Cache-first for all fonts, icons, images, and book pages
  if (isStaticAsset(url.pathname)) {
    const targetCacheName = isBookPage(url.pathname) ? PAGES_CACHE : CACHE_NAME;
    event.respondWith(
      caches.match(req, { ignoreSearch: true }).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((networkResp) => {
          if (networkResp && (networkResp.ok || networkResp.type === 'opaque')) {
            const copy = networkResp.clone();
            caches.open(targetCacheName).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return networkResp;
        });
      })
    );
    return;
  }

  const isCodeOrData =
    isNav ||
    /\.(html|htm|json|js|css)$/i.test(url.pathname) ||
    url.pathname.endsWith('/');

  const networkPromise = isCodeOrData
    ? fetchWithTimeout(new Request(req, { cache: 'no-store' }), 2200)
        .catch(() => fetchWithTimeout(req, 2200))
    : fetch(req);

  event.respondWith(
    networkPromise
      .then((networkResp) => {
        if (networkResp && (networkResp.ok || networkResp.type === 'opaque')) {
          const copy = networkResp.clone();
          const navCopy1 = isNav ? networkResp.clone() : null;
          const navCopy2 = isNav ? networkResp.clone() : null;
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(req, copy);
            if (navCopy1) cache.put('./index.html', navCopy1);
            if (navCopy2) cache.put('./', navCopy2);
          }).catch(() => {});
        }
        return networkResp;
      })
      .catch(async () => {
        const exact = await caches.match(req, { ignoreSearch: false });
        if (exact) return exact;

        const loose = await caches.match(req, { ignoreSearch: true });
        if (loose) return loose;

        if (isNav) {
          return (
            (await caches.match(req, { ignoreSearch: true })) ||
            (await caches.match('./index.html')) ||
            (await caches.match('./')) ||
            (await caches.match('index.html'))
          );
        }
        return undefined;
      })
  );
});
