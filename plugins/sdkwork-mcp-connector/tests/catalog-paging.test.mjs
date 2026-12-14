import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listCatalog, paginateCatalog } from '../src/catalog.js';

/**
 * The panel pages the market by pulling to the bottom: the Host catalog must
 * slice by page/pageSize while `total` stays the filtered count, and callers
 * that pass no paging params (dialog tool, discovery routes) keep full reads.
 */
const descriptors = Array.from({ length: 60 }, (_, index) => ({
  id: `c-${index}`,
  name: `Connector ${index}`,
  category: index % 2 === 0 ? 'A' : 'B',
  published: true,
  featured: index < 3,
}));

test('unpaged catalog reads return every descriptor with the total', () => {
  const page = paginateCatalog(descriptors, {});
  assert.equal(page.items.length, 60);
  assert.equal(page.total, 60);
  assert.equal(page.page, 1);
  assert.equal(page.pageSize, 60);
});

test('paged catalog reads slice in order and keep the filtered total', () => {
  const first = paginateCatalog(descriptors, { page: 1, pageSize: 24 });
  assert.equal(first.items.length, 24);
  assert.equal(first.items[0].id, 'c-0');
  assert.equal(first.total, 60);
  const second = paginateCatalog(descriptors, { page: 2, pageSize: 24 });
  assert.equal(second.items[0].id, 'c-24');
  const third = paginateCatalog(descriptors, { page: 3, pageSize: 24 });
  assert.equal(third.items.length, 12);
  assert.equal(third.items[third.items.length - 1].id, 'c-59');
  const beyond = paginateCatalog(descriptors, { page: 4, pageSize: 24 });
  assert.equal(beyond.items.length, 0);
  assert.equal(beyond.total, 60);
});

test('paging defaults and clamps match the panel contract', () => {
  const pageOnly = paginateCatalog(descriptors, { page: 2 });
  assert.equal(pageOnly.pageSize, 50);
  assert.equal(pageOnly.items[0].id, 'c-50');
  const clamped = paginateCatalog(descriptors, { page: 1, pageSize: 500 });
  assert.equal(clamped.pageSize, 200);
  const invalid = paginateCatalog(descriptors, { page: 0, pageSize: -1 });
  assert.equal(invalid.page, 1);
  assert.equal(invalid.pageSize, 50);
  assert.equal(invalid.items.length, 50);
});

test('listCatalog filtering happens before paging so total is the filtered count', () => {
  const filtered = listCatalog(descriptors, { category: 'A' });
  const page = paginateCatalog(filtered, { page: 2, pageSize: 24 });
  assert.equal(page.total, 30);
  assert.equal(page.items.length, 6);
  assert.ok(page.items.every((d) => d.category === 'A'));
});
