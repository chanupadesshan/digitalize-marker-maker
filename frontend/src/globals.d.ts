// The page keeps a few helpers on window (called from generated sheet tabs).
interface Window {
  [name: string]: any;
}
declare function applyCalc(root: any, view?: any): void;
declare function planMethod(): string;

// The page picks elements by selector and then uses them as inputs, buttons and so on.
interface ParentNode {
  querySelector(selectors: string): any;
  querySelectorAll(selectors: string): NodeListOf<any>;
}
interface Document {
  getElementById(id: string): any;
}
