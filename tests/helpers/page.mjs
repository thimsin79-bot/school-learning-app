// The few parts of a browser page that the student list uses, for tests without a browser.
class Node {
  constructor(tag) { Object.assign(this, { tag, props: {}, children: [], events: {}, hidden: false, className: '', text: '', style: {} }); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  querySelector() { return null; }
  setAttribute(name, value) { this.props[name] = value; if (name === 'hidden') this.hidden = true; }
  addEventListener(name, work) { this.events[name] = work; }
  get textContent() { return this.text || this.children.map((c) => c.textContent ?? String(c)).join(''); }
  set textContent(value) { this.text = value; }
  fire(name, value) { this.value = value; this.events[name]({ target: this }); }
}

export function useFakePage() {
  globalThis.document = { createElement: (tag) => new Node(tag) };
  const all = (node) => [node, ...node.children.filter((c) => c instanceof Node).flatMap(all)];
  return { node: (tag) => new Node(tag), all };
}
