/* Tiny template runtime: renders {{holes}}, sc-for, sc-if and on* handlers, then patches the DOM in place
   (so typing in inputs and dragging sliders keep their focus). */
(function () {
  var tplDoc = new DOMParser().parseFromString('<!doctype html><body>' + document.getElementById('tpl').textContent, 'text/html');
  var tplRoot = tplDoc.body;

  function lookup(path, scope) {
    path = path.trim();
    if (path === 'true') return true;
    if (path === 'false') return false;
    if (/^-?\d+(\.\d+)?$/.test(path)) return Number(path);
    var parts = path.split('.'), v = scope[parts[0]];
    for (var i = 1; i < parts.length && v != null; i++) v = v[parts[i]];
    return v;
  }
  var WHOLE = /^\s*\{\{([^}]+)\}\}\s*$/;
  function raw(str, scope) { var m = WHOLE.exec(str); return m ? lookup(m[1], scope) : str; }
  function interp(str, scope) {
    var m = WHOLE.exec(str);
    if (m) return lookup(m[1], scope);
    return str.replace(/\{\{([^}]+)\}\}/g, function (_, p) { var v = lookup(p, scope); return v == null ? '' : String(v); });
  }
  function bindOn(el) {
    el.__bound = el.__bound || {};
    Object.keys(el.__on || {}).forEach(function (ev) {
      if (el.__bound[ev]) return;
      el.__bound[ev] = true;
      el.addEventListener(ev, function (e) { if (el.__on && el.__on[ev]) el.__on[ev](e); });
    });
  }
  function renderChildren(node, scope, parent) {
    node.childNodes.forEach(function (c) { renderNode(c, scope, parent); });
  }
  function renderNode(node, scope, parent) {
    if (node.nodeType === 3) {
      parent.appendChild(document.createTextNode(node.data.replace(/\{\{([^}]+)\}\}/g, function (_, p) { var v = lookup(p, scope); return v == null ? '' : String(v); })));
      return;
    }
    if (node.nodeType !== 1) return;
    var tag = node.localName;
    if (tag === 'sc-for') {
      var list = raw(node.getAttribute('list'), scope) || [], as = node.getAttribute('as');
      list.forEach(function (item, i) { var s = Object.create(scope); s[as] = item; s.$index = i; renderChildren(node, s, parent); });
      return;
    }
    if (tag === 'sc-if') { if (raw(node.getAttribute('value'), scope)) renderChildren(node, scope, parent); return; }
    if (tag === 'helmet') return;
    var el = document.createElementNS(node.namespaceURI, node.localName);
    var on = {}, valueAttr, hasValue = false, isField = tag === 'input' || tag === 'textarea';
    Array.prototype.forEach.call(node.attributes, function (a) {
      var n = a.name;
      if (n.indexOf('hint-') === 0) return;
      if (/^on[a-z]+$/.test(n)) {
        var ev = n.slice(2), fn = raw(a.value, scope);
        if (typeof fn === 'function') { if (ev === 'change' && isField) ev = 'input'; on[ev] = fn; }
        return;
      }
      var v = interp(a.value, scope);
      if (n === 'value' && isField) { valueAttr = v; hasValue = true; return; }
      if (v == null) return;
      el.setAttribute(n, String(v));
    });
    el.__on = on; bindOn(el);
    if (hasValue) { el.__value = valueAttr == null ? '' : String(valueAttr); el.value = el.__value; }
    renderChildren(node, scope, el);
    parent.appendChild(el);
  }
  function syncAttrs(o, n) {
    Array.prototype.slice.call(o.attributes).forEach(function (a) { if (!n.hasAttribute(a.name)) o.removeAttribute(a.name); });
    Array.prototype.forEach.call(n.attributes, function (a) { if (o.getAttribute(a.name) !== a.value) o.setAttribute(a.name, a.value); });
    o.__on = n.__on; bindOn(o);
    if ('__value' in n) {
      o.__value = n.__value;
      if (o.value !== n.__value && (document.activeElement !== o || o.type === 'range')) o.value = n.__value;
    }
  }
  function patch(oldNode, newNode) {
    var oc = Array.prototype.slice.call(oldNode.childNodes), nc = Array.prototype.slice.call(newNode.childNodes);
    for (var i = 0; i < nc.length; i++) {
      var o = oc[i], n = nc[i];
      if (!o) { oldNode.appendChild(n); continue; }
      if (o.nodeType !== n.nodeType || o.nodeName !== n.nodeName) { oldNode.replaceChild(n, o); continue; }
      if (o.nodeType === 3) { if (o.data !== n.data) o.data = n.data; continue; }
      syncAttrs(o, n);
      patch(o, n);
    }
    for (var j = oc.length - 1; j >= nc.length; j--) oldNode.removeChild(oc[j]);
  }

  function DCLogic(props) { this.props = props || {}; }
  DCLogic.prototype.setState = function (p, cb) {
    var patchObj = typeof p === 'function' ? p(this.state) : p;
    this.state = Object.assign({}, this.state, patchObj);
    schedule(cb);
  };
  DCLogic.prototype.forceUpdate = function () { schedule(); };

  var inst, rootEl, queued = false, cbs = [];
  function schedule(cb) {
    if (cb) cbs.push(cb);
    if (queued) return;
    queued = true;
    Promise.resolve().then(flush);
  }
  function flush() {
    queued = false;
    var vals = inst.renderVals();
    var frag = document.createElement('div');
    renderChildren(tplRoot, vals, frag);
    patch(rootEl, frag);
    var run = cbs; cbs = [];
    run.forEach(function (f) { f(); });
  }
  window.RetirePlus = {
    start: function (Component) {
      rootEl = document.getElementById('app');
      inst = new Component({});
      flush();
      if (inst.componentDidMount) inst.componentDidMount();
    },
    DCLogic: DCLogic
  };
})();
