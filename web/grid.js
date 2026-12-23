// A small typing table for setup: figures, swimmers and coach cards. Rows copied from
// Excel can be pasted straight in, and Enter moves down like a spreadsheet.
import { esc } from "/common.js";

/**
 * cols: [{ key, label, width?, list?, placeholder? }]. A row's id is kept, hidden.
 * ordered: rows can be moved up. words: a pasted line without tabs splits on spaces ("TRE1a 2.7").
 */
export function makeGrid(el, { cols, rows, minRows = 1, ordered = false, words = false, addLabel = "Add row", onChange = () => {} }) {
  const blank = () => Object.fromEntries(cols.map((c) => [c.key, ""]));
  const isBlank = (r) => cols.every((c) => !String(r[c.key] ?? "").trim());
  let data = [];

  const set = (list) => {
    data = list.map((r) => ({ id: r.id, ...Object.fromEntries(cols.map((c) => [c.key, String(r[c.key] ?? "")])) }));
    while (data.length < minRows) data.push(blank());
    draw();
  };

  function draw(focus) {
    el.innerHTML = `<table class="typing"><thead><tr><th></th>${cols.map((c) => `<th${c.width ? ` style="width:${c.width}"` : ""}>${esc(c.label)}</th>`).join("")}<th></th></tr></thead>
      <tbody>${data.map((r, i) => `<tr>
        <td class="no">${i + 1}</td>
        ${cols.map((c, k) => `<td><input data-r="${i}" data-c="${k}" value="${esc(r[c.key])}" aria-label="${esc(c.label)}, row ${i + 1}" autocomplete="off" ${c.list ? `list="${c.list}"` : ""} ${c.placeholder ? `placeholder="${esc(c.placeholder)}"` : ""}></td>`).join("")}
        <td class="tools">${ordered ? `<button type="button" data-up="${i}" title="Move up" aria-label="Move row ${i + 1} up" ${i ? "" : "disabled"}>↑</button>` : ""}<button type="button" data-del="${i}" title="Remove this row" aria-label="Remove row ${i + 1}">×</button></td>
      </tr>`).join("")}</tbody></table>
      <button type="button" data-add="1" class="small">${esc(addLabel)}</button>`;
    if (focus) cell(...focus)?.focus();
  }
  const cell = (r, c) => el.querySelector(`input[data-r="${r}"][data-c="${c}"]`);
  const at = (t) => [Number(t.dataset.r), Number(t.dataset.c)];

  el.oninput = (e) => {
    if (e.target.dataset.r === undefined) return;
    const [r, c] = at(e.target);
    data[r][cols[c].key] = e.target.value;
    onChange();
  };
  el.onkeydown = (e) => {
    if (e.key !== "Enter" || e.target.dataset.r === undefined) return;
    e.preventDefault();
    const [r, c] = at(e.target);
    if (r + 1 === data.length) { data.push(blank()); draw([r + 1, c]); } else cell(r + 1, c).focus();
  };
  el.onpaste = (e) => {
    if (e.target.dataset.r === undefined) return;
    const text = e.clipboardData.getData("text").replace(/\r/g, "").replace(/\n+$/, "");
    const split = (line) => (/[\t;]/.test(line) ? line.split(/[\t;]/) : words ? line.trim().split(/\s+(?=[\d.,]+$)/) : [line]);
    let lines = text.split("\n").map(split);
    if (lines.length === 1 && lines[0].length === 1) return;   // one value: an ordinary paste
    e.preventDefault();
    const [r, c] = at(e.target);
    // Skip a heading row.
    if (lines.length > 1 && lines[0].every((v, k) => !v.trim() || v.trim().toLowerCase() === cols[c + k]?.label.toLowerCase())) lines = lines.slice(1);
    lines = lines.filter((l) => l.some((v) => v.trim()));
    lines.forEach((line, i) => {
      data[r + i] ??= blank();
      line.forEach((v, k) => { if (cols[c + k]) data[r + i][cols[c + k].key] = v.trim(); });
    });
    onChange();
    draw([Math.min(r + lines.length, data.length) - 1, c]);
  };
  el.onclick = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.add) { data.push(blank()); draw([data.length - 1, 0]); return; }
    const i = Number(b.dataset.up ?? b.dataset.del);
    if (b.dataset.up) { [data[i - 1], data[i]] = [data[i], data[i - 1]]; draw([i - 1, 0]); }
    else { data.splice(i, 1); if (!data.length) data.push(blank()); draw(); }
    onChange();
  };

  set(rows);
  return {
    /** Rows with anything typed in them. A row that had an id but was cleared counts as removed. */
    rows: () => data.filter((r) => !isBlank(r)),
    /** Change every row; used for copying a list or drawing lots. */
    replace: (list) => { set(list); onChange(); },
  };
}
