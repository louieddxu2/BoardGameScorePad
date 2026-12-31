// The expansion Crescendo of Harmonies: loaded after the game itself, whose answers it extends.
self.addOn = {
  code: ['tiles.py', 'whispers.py', 'again.py', 'crescendo.py'],
  data: ['numbers.bin'],
  start(py, data, base) {
    const more = py.pyimport('crescendo');
    more.load(data['numbers.bin']);
    const { live, answers } = base;
    // parts: which modules are in play, {tiles, whispers}
    const using = answer => (request, px) => { if (request.parts) more.choose(JSON.stringify(request.parts)); return answer(request, px); };
    return {
      ...base,
      answers: {
        ...answers,
        final: ({ w, h, keep, pose, way, side = '' }, px) => { if (way) py.pyimport('quick').on(way); return { text: more.final(px, w, h, !!keep, pose ? JSON.stringify(pose) : '', side) }; },
        stacks: using(({ more: second, export: out }) => { const text = more.stacks(!second); if (!out) return { text }; const p = live.hand_over(), read = p.toJs ? p.toJs() : p; p.destroy?.(); return { text, read }; }),
        pair: ({ on }) => ({ text: more.both(on) }),
        cards: using(({ w, h, pose }, px) => ({ text: more.cards(px, w, h, JSON.stringify(pose)) })),
        score: ({ read, tables, poses }) => ({ text: more.points(JSON.stringify(read), JSON.stringify(tables), JSON.stringify(poses)) }),
      },
    };
  },
};
