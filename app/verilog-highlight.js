'use strict';

// Highlight the text as written. Compilation, selection, undo and practice logs
// always use the native textarea, never the decorated markup.
(() => {
  const keywords = new Set((
    'module endmodule function endfunction task endtask begin end if else case casez casex endcase ' +
    'default for while repeat forever generate endgenerate initial always always_ff always_comb ' +
    'always_latch assign deassign posedge negedge or wait disable fork join return unique priority ' +
    'and nand nor xor xnor not buf bufif0 bufif1 primitive endprimitive force release'
  ).split(' '));
  const types = new Set((
    'input output inout wire reg logic bit integer int time real signed unsigned parameter ' +
    'localparam genvar typedef enum struct automatic tri supply0 supply1'
  ).split(' '));
  // Strings and comments consume their contents before any inner token can match.
  const tokens = /\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\[^\r\n]|[^"\\\r\n])*"?|\\\S+|[\x60$][\w$]+|(?:\d[\d_]*)?'[sS]?[bBoOdDhH][\da-fA-F_xXzZ?]+|'[01xXzZ]|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?|[a-zA-Z_][\w$]*|[+\-*\/%<>=!&|~^?:@#]+|[()[\]{};,]/g;
  const escape = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  function highlight(source) {
    let html = '', start = 0, nameNext = false;
    for (const match of source.matchAll(tokens)) {
      const word = match[0];
      let style;
      if (word.startsWith('//') || word.startsWith('/*')) style = /\bTODO\b/.test(word) ? 'todo' : 'comment';
      else if (word[0] === '"') style = 'string';
      else if (/^[$\x60]/.test(word)) style = 'system';
      else if (/^[\d']/.test(word)) style = 'number';
      else if (keywords.has(word)) style = 'keyword';
      else if (types.has(word)) style = 'type';
      else if (/^[a-zA-Z_\\]/.test(word)) style = nameNext ? 'name' : 'signal';
      else style = /^[()[\]{};,]/.test(word) ? 'punctuation' : 'operator';
      if (style !== 'comment' && style !== 'todo') nameNext = word === 'module' || word === 'task';
      html += escape(source.slice(start, match.index)) + '<span class="hdl-' + style + '">' + escape(word) + '</span>';
      start = match.index + word.length;
    }
    return html + escape(source.slice(start));
  }

  if (typeof module !== 'undefined') module.exports = { highlight };
  if (typeof document === 'undefined' || typeof ResizeObserver === 'undefined') return;

  const editors = new WeakMap();
  function attach(editor) {
    const layer = document.createElement('div');
    layer.className = 'hdl-layer';
    const mirror = document.createElement('pre');
    mirror.className = 'hdl-colors';
    mirror.setAttribute('aria-hidden', 'true');
    editor.before(layer);
    layer.append(editor, mirror);
    editor.wrap = 'off';
    const sync = () => {
      mirror.scrollTop = editor.scrollTop;
      mirror.scrollLeft = editor.scrollLeft;
    };
    const resize = () => {
      const css = getComputedStyle(editor);
      for (const prop of ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing',
        'wordSpacing', 'tabSize', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft']) {
        mirror.style[prop] = css[prop];
      }
      // Match the inner viewport even with native scrollbars and resizable editors.
      mirror.style.top = editor.clientTop + 'px';
      mirror.style.left = editor.clientLeft + 'px';
      mirror.style.width = editor.clientWidth + 'px';
      mirror.style.height = editor.clientHeight + 'px';
      sync();
    };
    let previous;
    const paint = () => {
      const source = editor.value;
      if (source === previous) return;
      previous = source;
      // Very large pastes keep the native editor responsive.
      if (source.length > 100000) {
        layer.classList.remove('hdl-ready');
        mirror.replaceChildren();
        return;
      }
      mirror.innerHTML = highlight(source) + (source.endsWith('\n') ? '\u200b' : '');
      layer.classList.add('hdl-ready');
      sync();
    };
    editors.set(editor, paint);
    editor.addEventListener('input', paint);
    editor.addEventListener('scroll', sync, {passive: true});
    new ResizeObserver(resize).observe(editor);
    resize();
    return paint;
  }

  function refresh(editor) {
    if (editor) (editors.get(editor) || attach(editor))();
  }
  function render(container) {
    container.querySelectorAll('#verilog-editor, #view-wave-code textarea, #fpga-hdl-source, .challenge-hdl-editor, textarea[data-verilog]').forEach(refresh);
    container.querySelectorAll('pre[data-verilog]').forEach(pre => {
      if (!pre.closest('details:not([open])') && !pre.classList.contains('hdl-painted')) {
        pre.innerHTML = highlight(pre.textContent);
        pre.classList.add('hdl-painted');
      }
    });
  }

  window.VerilogHighlight = { render, refresh };
  // Teacher reports can contain many submissions. Color them only when opened.
  document.addEventListener('toggle', event => {
    if (event.target.matches('details[open]')) render(event.target);
  }, true);
  render(document);
})();
