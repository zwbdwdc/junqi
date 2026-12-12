// Local line icons. Decorative geometry is never derived from a hidden rank.
const icons = {
  peak: 'M2 19 9.5 5l4 7 3.2-5L23 19ZM6.6 10.4l3 .8 2.2-1.9M12 19l2-3.7',
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5Q17 3 12 6v14M5 9l4 .5M15 9.5l4-.5',
  scroll: 'M6 3h13a2 2 0 0 1 2 2v3h-4M17 17V5a2 2 0 1 1 4 0M6 3Q4 3 4 6v11M2 17h15q0 4-4 4H6q-4 0-4-4ZM8 8h5M8 12h5',
  gear: 'M10 2h4l.6 2.7 2.4 1.4 2.6-.8 2 3.5-2 1.9v2.6l2 1.9-2 3.5-2.6-.8-2.4 1.4L14 22h-4l-.6-2.7L7 17.9l-2.6.8-2-3.5 2-1.9v-2.6l-2-1.9 2-3.5 2.6.8 2.4-1.4ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  plus: 'M4 12h16M12 4v16',
  flag: 'M5 21V3m0 1q4-2 8 0t7 0v10q-3 2-7 0t-8 0',
  shuffle: 'M3 6h2c6 0 7 12 13 12h3M3 18h2q3 0 5-3M14 9q2-3 4-3h3M18 3l3 3-3 3M18 15l3 3-3 3',
  mirror: 'M12 3v18M8 6 2 18h6ZM16 6l6 12h-6Z',
  save: 'M4 3h13l4 4v14H3V3ZM8 3v6h8V3M7 21v-7h10v7',
  folder: 'M3 18V5h7l2 3h8v3M2.8 19l2-8h17l-2.5 8Z',
  undo: 'M4 10h10q7 0 7 8M9 5l-5 5 5 5',
  redo: 'M20 10H10q-7 0-7 8M15 5l5 5-5 5',
  empty: 'M4 6h16M9 3h6M6 6l1 15h10l1-15M10 10v7M14 10v7',
  branch: 'M6 21V7M3 10l3-3 3 3M6 18c0-6 12-5 12-14M14 7l4-4 3 4',
  light: 'M9 18C9 14 5 14 5 9a7 7 0 0 1 14 0c0 5-4 5-4 9ZM10 21h4'
};
export function decorate(pos) {
  for (const node of document.querySelectorAll('[data-icon]')) {
    node.insertAdjacentHTML('afterbegin', '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="' + icons[node.dataset.icon] + '"/></svg>');
  }
  const axis = document.querySelector('.axis');
  function label(value, x, y) {
    const span = document.createElement('span');
    span.style.left = x < 0 ? '-8px' : x > 100 ? 'calc(100% + 8px)' : x + '%';
    span.style.top = y + '%';
    span.textContent = value;
    axis.append(span);
  }
  for (let col = 0; col < 5; col++) {
    for (const y of [1.38, 98.62]) label('ABCDE'[col], pos(col)[0] / 5, y);
  }
  for (let row = 0; row < 12; row++) {
    for (const x of [-1.75, 101.75]) label(12 - row, x, pos(5 * row)[1] / 6.65);
  }
}
