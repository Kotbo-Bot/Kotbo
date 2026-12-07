import { describe, expect, it } from 'bun:test';
import { frameMeter, weakDevice } from './perf';

describe('mode allégé du Wrapped', () => {
  it('reconnaît une petite machine, pas une machine qui ne dit rien', () => {
    expect(weakDevice({ deviceMemory: 4, hardwareConcurrency: 16 })).toBe(true);
    expect(weakDevice({ deviceMemory: 8, hardwareConcurrency: 4 })).toBe(true);
    expect(weakDevice({})).toBe(false);
  });

  it('se déclenche sur des saccades groupées, pas isolées ni au retour d’onglet', () => {
    let hits = 0;
    const measure = frameMeter(() => { hits += 1; });
    for (let i = 0; i < 600; i++) measure(i % 10 === 0 ? 60 : 16);
    measure(5000);
    expect(hits).toBe(0);
    for (let i = 0; i < 60; i++) measure(60);
    expect(hits).toBe(1);
  });
});
