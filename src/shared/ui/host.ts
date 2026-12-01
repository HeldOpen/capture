import css from './host.css?inline';

export function createWidgetHost(): HTMLDivElement {
  const host = document.createElement('div');
  const sheet = new CSSStyleSheet();
  sheet.insertRule(css);
  // Page rules take precedence over :host, so the reset must live inline.
  host.style.cssText = (sheet.cssRules[0] as CSSStyleRule).style.cssText;
  return host;
}
