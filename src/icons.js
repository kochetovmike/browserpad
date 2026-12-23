// 16×16 line icons, drawn with currentColor (same set as BrowserTools).
const I = {
  home: '<path d="M2.5 7.5 8 3l5.5 4.5V13h-3.5V9.5h-4V13H2.5z"/>',
  about: '<circle cx="8" cy="8" r="6.2"/><path d="M8 7.2v4M8 4.6v.1"/>',
  source: '<path d="M5.5 4 2 8l3.5 4M10.5 4 14 8l-3.5 4"/>',
  prefs: '<path d="M2.5 4.5h6M11.5 4.5h2M2.5 11.5h2M7.5 11.5h6"/><circle cx="10" cy="4.5" r="1.5"/><circle cx="6" cy="11.5" r="1.5"/>',
  note: '<path d="M2 3.5h12v9H2zM4.5 9.5c1.5-3 2.5-3 3 0s2 1.5 4-1.5"/>',
  pdf: '<path d="M3.5 2h6l3 3v9h-9zM5.5 7.5h5M5.5 10h5"/>',
  side: '<path d="M2 3h12v10H2zM6 3v10"/>',
  undo: '<path d="M5.5 3 2.5 6l3 3M2.5 6H10a3.5 3.5 0 0 1 0 7H6"/>',
  redo: '<path d="m10.5 3 3 3-3 3M13.5 6H6a3.5 3.5 0 0 0 0 7h4"/>',
  minus: '<path d="M3.5 8h9"/>', plus: '<path d="M3.5 8h9M8 3.5v9"/>',
  fitw: '<path d="M2 3v10M14 3v10M4.5 8h7M6.5 6l-2 2 2 2M9.5 6l2 2-2 2"/>',
  fitp: '<path d="M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3"/>',
  select: '<path d="m3.5 2.5 9 5-4 1.2-1.8 4z"/>',
  pen: '<path d="M10.5 2.5l3 3L6 13H3v-3zM9 4l3 3"/>',
  hl: '<path d="m9.5 2.5 4 4-5 5h-3l-1-1v-3zM2.5 14h11"/>',
  eraser: '<path d="m9 3 4.5 4.5-5.5 5.5H5.5L2.5 10zM6 6l4.5 4.5M8 13h6"/>',
  text: '<path d="M3 5V3h10v2M8 3v10M6 13h4"/>',
  image: '<path d="M2 3h12v10H2zM2 11l3.5-3.5 3 3 2-2L14 11.5"/><circle cx="10.5" cy="5.8" r="1"/>',
  line: '<path d="M3 13 13 3"/>', arrow: '<path d="M3 13 13 3M7.5 3H13v5.5"/>',
  rect: '<path d="M2.5 4h11v8h-11z"/>', ellipse: '<ellipse cx="8" cy="8" rx="6" ry="4.5"/>',
  turn: '<path d="M2 8.5h9v5H2zM4.5 6V2.5h4V6M11 3.5c2 0 3 1 3 3M12.5 5.5 14 7l1.3-1.6"/>',
  up: '<path d="M8 13V3M4 7l4-4 4 4"/>', down: '<path d="M8 3v10M4 9l4 4 4-4"/>',
  blank: '<path d="M3.5 2h6l3 3v9h-9zM8 6.5v5M5.5 9h5"/>',
  dup: '<path d="M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3"/>',
  trash: '<path d="M2.5 4.5h11M6 4.5v-2h4v2M4 4.5l.6 9h6.8l.6-9M6.7 7v4M9.3 7v4"/>',
  install: '<path d="M8 2.5v7.5M5 7l3 3 3-3M3 12.5h10"/>'
};
export const icon = (name, cls) => '<svg' + (cls ? ' class="' + cls + '"' : '') + ' viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" '
  + 'stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">' + I[name] + '</svg>';
