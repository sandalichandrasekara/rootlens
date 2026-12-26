import '@testing-library/jest-dom';
import { TextEncoder, TextDecoder } from 'util';

// jsdom (Jest 27, bundled with react-scripts) lacks these browser APIs.
// React Router v7 needs TextEncoder; Recharts' ResponsiveContainer needs ResizeObserver.
global.TextEncoder = TextEncoder;
global.TextDecoder = TextDecoder;
global.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.scrollTo = () => {};
