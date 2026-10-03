import { BrowserWebview } from './browserRegistry';

export interface ElementTarget {
  selector?: string;
  index?: number;
}

export interface SnapshotOptions {
  maxText?: number;
  maxElements?: number;
}

export interface WaitOptions extends ElementTarget {
  url?: string;
  expression?: string;
  timeoutMs?: number;
  pollMs?: number;
}

export type BrowserActionResult = { ok: boolean; error?: string } & Record<string, unknown>;

// Runs inside the guest page via `webview.executeJavaScript`. Written without
// backticks or `${}` so it can be embedded in a template literal below.
const PAGE_HELPER = `
(function (op) {
  try {
    var result = { ok: true }
    var doc = document

    function visible(el) {
      if (!el || el.nodeType !== 1) return false
      var style = el.ownerDocument.defaultView.getComputedStyle(el)
      if (style.display === 'none' || style.visibility === 'hidden') return false
      var opacity = Number(style.opacity || 1)
      if (opacity < 0.05) return false
      var rect = el.getBoundingClientRect()
      return rect.width > 0 && rect.height > 0
    }

    function collectInteractive() {
      var selector = 'a[href],button,input,select,textarea,[role="button"],[role="link"],[role="textbox"],[role="checkbox"],[role="combobox"],[role="radio"],[role="tab"],[role="menu"]'
      var nodes = Array.prototype.slice.call(doc.querySelectorAll(selector))
      return nodes.filter(visible)
    }

    function quote(value) {
      return String(value).replace(/"/g, '\\\\"')
    }

    function getLabel(el) {
      if (el.labels && el.labels.length) {
        var label = el.labels[0].textContent || ''
        if (label.trim()) return label.trim().slice(0, 80)
      }
      var id = el.getAttribute('id')
      if (id) {
        var forLabel = doc.querySelector('label[for="' + quote(id) + '"]')
        if (forLabel && forLabel.textContent.trim()) return forLabel.textContent.trim().slice(0, 80)
      }
      var aria = el.getAttribute('aria-label')
      if (aria && aria.trim()) return aria.trim().slice(0, 80)
      var placeholder = el.getAttribute('placeholder')
      if (placeholder && placeholder.trim()) return placeholder.trim().slice(0, 80)
      var title = el.getAttribute('title')
      if (title && title.trim()) return title.trim().slice(0, 80)
      if (el.textContent) {
        var text = el.textContent.trim()
        if (text && text.length < 120) return text.slice(0, 80)
      }
      return ''
    }

    function pathFor(el) {
      var testId = el.getAttribute && el.getAttribute('data-testid')
      if (testId) return '[data-testid="' + quote(testId) + '"]'
      if (el.id) return '#' + quote(el.id)
      var name = el.getAttribute && el.getAttribute('name')
      if (name) return el.tagName.toLowerCase() + '[name="' + quote(name) + '"]'
      var parts = []
      var node = el
      while (node && node.nodeType === 1 && parts.length < 5) {
        var tag = node.tagName.toLowerCase()
        var nth = 1
        var sibling = node
        while ((sibling = sibling.previousElementSibling)) {
          if (sibling.tagName === node.tagName) nth++
        }
        parts.unshift(tag + ':nth-of-type(' + nth + ')')
        node = node.parentElement
      }
      return parts.join(' > ')
    }

    function collectAttributes(el) {
      var attrs = {}
      if (!el.attributes) return attrs
      for (var i = 0; i < el.attributes.length; i++) {
        var attr = el.attributes[i]
        if (attr.name === 'style' || attr.name === 'class') continue
        attrs[attr.name] = attr.value
      }
      return attrs
    }

    function describe(el) {
      var rect = el.getBoundingClientRect()
      var text = el.textContent ? el.textContent.trim().replace(/\\s+/g, ' ').slice(0, 80) : ''
      return {
        index: null,
        tag: el.tagName.toLowerCase(),
        role: (el.getAttribute && el.getAttribute('role')) || '',
        type: (el.getAttribute && el.getAttribute('type')) || '',
        label: getLabel(el),
        selector: pathFor(el),
        value: el.value != null ? String(el.value) : '',
        text: text,
        attributes: collectAttributes(el),
        box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
      }
    }

    function resolveElement(op) {
      var list = collectInteractive()
      if (op.index != null && list[op.index]) return list[op.index]
      if (op.selector) {
        var found = doc.querySelector(op.selector)
        if (found && visible(found)) return found
      }
      return null
    }

    if (op.op === 'snapshot') {
      var maxText = op.maxText || 2000
      var maxElements = op.maxElements || 120
      var elements = collectInteractive().slice(0, maxElements).map(describe)
      for (var e = 0; e < elements.length; e++) elements[e].index = e
      var bodyText = doc.body ? (doc.body.innerText || doc.body.textContent || '') : ''
      result.url = location.href
      result.title = doc.title
      result.readyState = doc.readyState
      result.text = bodyText.replace(/\\s+/g, ' ').trim().slice(0, maxText)
      result.elements = elements
      return result
    }

    if (op.op === 'getElement') {
      var el = resolveElement(op)
      if (!el) return { ok: false, error: 'Element not found' }
      return { ok: true, element: describe(el) }
    }

    if (op.op === 'click') {
      var el = resolveElement(op)
      if (!el) return { ok: false, error: 'Element not found' }
      el.scrollIntoView({ block: 'center' })
      el.focus()
      el.click()
      return { ok: true, element: describe(el) }
    }

    if (op.op === 'type') {
      var el = resolveElement(op)
      if (!el) return { ok: false, error: 'Element not found' }
      el.scrollIntoView({ block: 'center' })
      el.focus()
      if (op.clear) el.value = ''
      var proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype
      var desc = Object.getOwnPropertyDescriptor(proto, 'value')
      if (desc && desc.set) desc.set.call(el, String(op.text))
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
      return { ok: true, value: el.value, element: describe(el) }
    }

    if (op.op === 'select') {
      var el = resolveElement(op)
      if (!el) return { ok: false, error: 'Element not found' }
      var chosen = false
      var options = el.options || []
      for (var o = 0; o < options.length; o++) {
        if (String(options[o].value) === String(op.value) || options[o].textContent.trim() === String(op.value)) {
          options[o].selected = true
          chosen = true
          break
        }
      }
      if (!chosen) return { ok: false, error: 'Option not found: ' + op.value }
      el.dispatchEvent(new Event('change', { bubbles: true }))
      return { ok: true, value: el.value }
    }

    if (op.op === 'hover' || op.op === 'focus') {
      var el = resolveElement(op)
      if (!el) return { ok: false, error: 'Element not found' }
      el.scrollIntoView({ block: 'center' })
      el.focus()
      var evt = new MouseEvent(op.op === 'hover' ? 'mouseover' : 'focus', { bubbles: true, cancelable: true })
      el.dispatchEvent(evt)
      return { ok: true, element: describe(el) }
    }

    if (op.op === 'evaluate') {
      if (op.error) return { ok: false, error: op.error }
      var value = op.value
      if (value && value.nodeType === 1) value = describe(value)
      if (value && value.nodeType === 9) value = { title: value.title, url: value.location.href }
      if (value && typeof value === 'object') {
        try {
          var json = JSON.stringify(value, null, 2)
          if (typeof json === 'string' && json.length > 20000) json = json.slice(0, 20000) + '...[truncated]'
          value = json
        } catch (e) {
          value = String(value)
        }
      }
      if (typeof value === 'string' && value.length > 20000) value = value.slice(0, 20000) + '...[truncated]'
      return { ok: true, value: value }
    }

    if (op.op === 'waitFor') {
      var matched = false
      if (op.selector) matched = !!doc.querySelector(op.selector)
      if (op.url && location.href.indexOf(String(op.url)) !== -1) matched = true
      if (op.expression && op.probe) matched = true
      return { ok: true, matched: matched }
    }

    return { ok: false, error: 'Unknown op: ' + op.op }
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) }
  }
})
`;

// executeJavaScript is rejected while the webview is not attached / before
// dom-ready, and while a navigation replaces the page (e.g. right after a
// panel is opened or a link is clicked). Those are retried until the page is
// ready; script errors are returned immediately. A freshly mounted <webview>
// does not even expose its methods until it is attached ("is not a function").
const TRANSIENT_ERROR = /dom-ready|attached to the DOM|Script failed to execute|destroyed|navigat|context|is not a function/i;
const READY_TIMEOUT_MS = 15000;

const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error);

const withPageReady = async <T>(action: () => Promise<T>): Promise<T> => {
  const startedAt = Date.now();
  for (;;) {
    try {
      return await action();
    } catch (error) {
      if (!TRANSIENT_ERROR.test(errorMessage(error)) || Date.now() - startedAt > READY_TIMEOUT_MS) throw error;
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
};

const runScript = async (webview: BrowserWebview, code: string): Promise<BrowserActionResult> => {
  try {
    const result = await withPageReady(() => webview.executeJavaScript(code));
    return (result ?? { ok: false, error: 'No result from page' }) as BrowserActionResult;
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
};

const runPage = (webview: BrowserWebview, op: Record<string, unknown>) =>
  runScript(webview, `${PAGE_HELPER}(${JSON.stringify(op)})`);

// Evaluates a user expression inline (awaiting promises) and hands the value to
// the page helper for serialization.
const runPageWithExpression = (
  webview: BrowserWebview,
  op: Record<string, unknown>,
  expression: string,
  field: 'value' | 'probe'
) => runScript(webview, `(async function () {
  var op = ${JSON.stringify(op)};
  try {
    var value = await (${expression}\n);
    op.${field} = ${field === 'probe' ? '!!value' : 'value'};
  } catch (err) {
    ${field === 'probe' ? 'op.probe = false' : "op.error = String((err && err.message) || err)"};
  }
  return (${PAGE_HELPER})(op);
})()`);

export const browserSnapshot = (webview: BrowserWebview, options: SnapshotOptions = {}) =>
  runPage(webview, { op: 'snapshot', maxText: options.maxText, maxElements: options.maxElements });

export const browserGetElement = (webview: BrowserWebview, target: ElementTarget = {}) =>
  runPage(webview, { op: 'getElement', selector: target.selector, index: target.index });

export const browserClick = (webview: BrowserWebview, target: ElementTarget = {}) =>
  runPage(webview, { op: 'click', selector: target.selector, index: target.index });

export const browserType = (webview: BrowserWebview, target: ElementTarget, text: string, clear = false) =>
  runPage(webview, { op: 'type', selector: target.selector, index: target.index, text, clear });

export const browserSelect = (webview: BrowserWebview, target: ElementTarget, value: string) =>
  runPage(webview, { op: 'select', selector: target.selector, index: target.index, value });

export const browserHover = (webview: BrowserWebview, target: ElementTarget = {}) =>
  runPage(webview, { op: 'hover', selector: target.selector, index: target.index });

export const browserFocus = (webview: BrowserWebview, target: ElementTarget = {}) =>
  runPage(webview, { op: 'focus', selector: target.selector, index: target.index });

export const browserEvaluate = (webview: BrowserWebview, expression: string) =>
  runPageWithExpression(webview, { op: 'evaluate' }, expression, 'value');

export const browserWaitFor = async (webview: BrowserWebview, options: WaitOptions): Promise<BrowserActionResult> => {
  const timeoutMs = options.timeoutMs ?? 10000;
  const pollMs = options.pollMs ?? 250;
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    const op = {
      op: 'waitFor',
      selector: options.selector,
      index: options.index,
      url: options.url,
      expression: options.expression
    };
    const probe = options.expression
      ? await runPageWithExpression(webview, op, options.expression, 'probe')
      : await runPage(webview, op);
    if (probe.ok && probe.matched) {
      return { ok: true, matched: true, waitedMs: Date.now() - startedAt };
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }

  return { ok: false, error: 'Timed out waiting for condition', matched: false, waitedMs: timeoutMs };
};

export const browserScreenshot = async (webview: BrowserWebview): Promise<BrowserActionResult> => {
  try {
    const image = await withPageReady(() => webview.capturePage());
    const dataUrl = image.toDataURL();
    const base64 = dataUrl.includes(',') ? dataUrl.slice(dataUrl.indexOf(',') + 1) : '';
    return { ok: true, base64, mime: 'image/png' };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
};
