'use strict';
// Run without a network connection. No customer PDFs or catalogue credentials needed.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8').replace(/\r\n/g, '\n');
const loader = read('src/features/catalog/ocr-and-card-document.js');
const client = read('src/features/catalog/catalog.html');
const script = read('tours/17326/tour-card.js');
const cards = JSON.parse(script.split('const projects=')[1].split(';\nconst lookup')[0]);
const numbers = cards.map(c => c.number);
const staffNumbers = JSON.parse(loader.match(/(\["\d+"(?:,\s*"\d+")*\])\.includes\(number\) \? .*tour-card\.css/)[1]);
assert.deepEqual(staffNumbers.sort(), [...numbers].sort(), 'Check the employee viewer and shared link');
assert.equal(new Set(numbers).size, cards.length);
assert.equal(new Set(cards.map(c => c.id)).size, cards.length);
for (const ext of ['js', 'css']) {
  const url = client.match(new RegExp('tours/17326/tour-card\\.' + ext + '[^"]*'))[0];
  assert(loader.includes('"' + url + '"'), 'Staff and shared links must use the same ' + ext);
}

function contents(markup) {
  const result = {};
  for (const type of ['architecture', 'interiors']) {
    const part = markup.split('<section class="book-section ' + type + '"')[1].split('</section>')[0];
    const rows = part.match(/<tbody>([\s\S]*?)<\/tbody>/)[1];
    const count = Number(part.match(/<tfoot>[\s\S]*?<td>(\d+)<\/td>/)[1]);
    const values = [...rows.matchAll(/<td>(\d+)<\/td>/g)].map(m => Number(m[1]));
    assert(values.length && values.every(n => n > 0));
    assert.equal(values.reduce((a, b) => a + b, 0), count, type);
    assert(part.includes(count + '&nbsp;'), type + ' count in title');
    result[type] = { rows, count };
  }
  return result;
}

function visit(number, html) {
  const nodes = JSON.parse(html.match(/const nodes=(\{.*?\})[,;]/)[1]);
  const graph = new Map(Object.keys(nodes).map(k => [k, new Set()]));
  for (const [, from, to] of html.matchAll(/connect\(["']([\w-]+)["'],\s*["']([\w-]+)["']/g)) {
    assert(from !== to && graph.has(from) && graph.has(to), number + ' ' + from + ' / ' + to);
    graph.get(from).add(to);
    graph.get(to).add(from);
  }
  const startKey = html.match(/\bstartKey\s*=\s*["']([\w-]+)["']/)?.[1] ?? 'entry';
  assert(graph.has(startKey), number + ' missing start point');
  const reached = new Set([startKey]);
  for (const node of reached) for (const next of graph.get(node)) reached.add(next);
  assert.equal(reached.size, graph.size, number + ' unreachable viewpoints');
  const pan = JSON.parse(html.match(/\bpan=(\{.*?\})[,;]/)[1]);
  assert.deepEqual(Object.keys(pan).sort(), [...reached].sort());
  for (const [key, file] of Object.entries(pan)) {
    assert.equal(file, 'assets' + number + '/p-' + key + '.jpg');
    media(number, file);
    media(number, file.replace('/p-', '/low-p-'));
  }
  return reached.size;
}

function media(number, file) {
  assert.match(file, /^assets\d+\/[\w-]+\.jpg$/);
  const bytes = fs.readFileSync(path.join(root, 'tours', number, file));
  assert.equal(bytes.readUInt16BE(0), 0xffd8, file);
  assert.equal(bytes.readUInt16BE(bytes.length - 2), 0xffd9, file);
}

for (const { number, pictures, descriptions, markup } of cards) {
  assert.match(number, /^\d+$/);
  const html = read('tours/' + number + '/tour.html');
  assert.doesNotMatch(html + markup, /\.pdf\b|<[^>]*\sdownload(?:[\s=>])|cardViewerEditBtn/i);
  const books = contents(markup);
  assert.deepEqual(books, contents(html), number + ' album tables differ');
  const size = visit(number, html);
  const gallery = JSON.parse(html.match(/\bphotos=(\[\[.*?\]\])/)[1]).map(([src]) => src.split('?')[0]);
  for (const [key, label] of pictures) {
    assert(label && descriptions[key], number + ' missing caption ' + key);
    const src = 'assets' + number + '/s-' + key + '.jpg';
    assert(gallery.includes(src), number + ' missing still ' + key);
    media(number, src);
    media(number, src.replace('/s-', '/thumb-s-'));
  }
  console.log(number, books.architecture.count, '+', books.interiors.count, 'pages,', size, 'panoramas,', pictures.length, 'stills');
}