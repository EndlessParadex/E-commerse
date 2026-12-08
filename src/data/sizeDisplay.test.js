import assert from 'node:assert/strict';
import test from 'node:test';
import { displaySize, displaySizeOf } from './sizeDisplay.js';

test('ukuran 1000 g/ml ke atas tampil sebagai kg/L', () => {
  assert.equal(displaySize('1000g'), '1kg');
  assert.equal(displaySize('5000g'), '5kg');
  assert.equal(displaySize('22000g'), '22kg');
  assert.equal(displaySize('1500g'), '1,5kg');
  assert.equal(displaySize('1250 gr'), '1,25kg');
  assert.equal(displaySize('2000ml'), '2L');
  assert.equal(displaySize('1500ML'), '1,5L');
});

test('ukuran kecil dan label lain tidak berubah', () => {
  assert.equal(displaySize('135ml'), '135ml');
  assert.equal(displaySize('9g'), '9g');
  assert.equal(displaySize('999g'), '999g');
  assert.equal(displaySize('12pcs'), '12pcs');
  assert.equal(displaySize('Isi 10'), 'Isi 10');
  assert.equal(displaySize(''), '');
  assert.equal(displaySize(undefined), '');
});

test('nilai dan satuan terpisah dari formulir admin', () => {
  assert.equal(displaySizeOf(22000, 'g'), '22kg');
  assert.equal(displaySizeOf('535', 'ml'), '535ml');
});
