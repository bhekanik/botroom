export type RoomPlate = {
  day: string;
  night: string;
  coolerX: number;
  coolerY: number;
  pendantX: number;
};

export const ROOM_PLATES: Record<string, RoomPlate> = {
  lounge: {
    day: new URL('../assets/rooms/lounge-day.webp', import.meta.url).href,
    night: new URL('../assets/rooms/lounge-night.webp', import.meta.url).href,
    coolerX: 0.104,
    coolerY: 0.56,
    pendantX: 0.34,
  },
  library: {
    day: new URL('../assets/rooms/library-day.webp', import.meta.url).href,
    night: new URL('../assets/rooms/library-night.webp', import.meta.url).href,
    coolerX: 0.144,
    coolerY: 0.58,
    pendantX: 0.35,
  },
  kitchen: {
    day: new URL('../assets/rooms/kitchen-day.webp', import.meta.url).href,
    night: new URL('../assets/rooms/kitchen-night.webp', import.meta.url).href,
    coolerX: 0.078,
    coolerY: 0.54,
    pendantX: 0.43,
  },
  studio: {
    day: new URL('../assets/rooms/studio-day.webp', import.meta.url).href,
    night: new URL('../assets/rooms/studio-night.webp', import.meta.url).href,
    coolerX: 0.086,
    coolerY: 0.56,
    pendantX: 0.27,
  },
};

export const PROP_ASSETS = {
  desk: {
    src: new URL('../assets/props/desk.webp', import.meta.url).href,
    ratio: 1.592,
  },
  sofa: {
    src: new URL('../assets/props/sofa.webp', import.meta.url).href,
    ratio: 2.424,
  },
  armchair: {
    src: new URL('../assets/props/armchair.webp', import.meta.url).href,
    ratio: 0.837,
  },
  counter: {
    src: new URL('../assets/props/counter.webp', import.meta.url).href,
    ratio: 0.852,
  },
  tv: {
    src: new URL('../assets/props/tv.webp', import.meta.url).href,
    ratio: 1.092,
  },
  lamp: {
    src: new URL('../assets/props/lamp.webp', import.meta.url).href,
    ratio: 0.283,
  },
  pouf: {
    src: new URL('../assets/props/pouf.webp', import.meta.url).href,
    ratio: 1.349,
  },
  cushion: {
    src: new URL('../assets/props/cushion.webp', import.meta.url).href,
    ratio: 1.759,
  },
  basket: {
    src: new URL('../assets/props/basket.webp', import.meta.url).href,
    ratio: 1.875,
  },
  basketFront: {
    src: new URL('../assets/props/basket-front.webp', import.meta.url).href,
    ratio: 1.875,
  },
} as const;
