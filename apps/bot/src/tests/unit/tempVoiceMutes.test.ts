import { describe, expect, it } from 'bun:test';
import { mutesALever, noterMutes, oublierMutes } from '../../services/features/tempVoiceMutes.js';

describe('mutes du propriétaire d’un salon temporaire', () => {
  it('se lèvent hors du salon, pas dedans ni hors vocal', () => {
    noterMutes('g', 'u1', [{ key: 'mute', new: true }], 'salon');
    noterMutes('g', 'u1', [{ key: 'deaf', new: true }], 'salon');
    expect(mutesALever('g', 'u1', 'salon')).toBeNull();
    expect(mutesALever('g', 'u1', null)).toBeNull();
    expect(mutesALever('g', 'u1', 'autre')).toEqual({ mute: false, deaf: false });
    oublierMutes('g', 'u1');
    expect(mutesALever('g', 'u1', 'autre')).toBeNull();
  });

  it('laisse en place un mute qui n’est pas du propriétaire', () => {
    noterMutes('g', 'u2', [{ key: 'mute', new: true }], null);
    expect(mutesALever('g', 'u2', 'autre')).toBeNull();

    noterMutes('g', 'u3', [{ key: 'mute', new: true }], 'salon');
    noterMutes('g', 'u3', [{ key: 'mute', new: false }], null);
    noterMutes('g', 'u3', [{ key: 'mute', new: true }], null);
    expect(mutesALever('g', 'u3', 'autre')).toBeNull();
  });
});
