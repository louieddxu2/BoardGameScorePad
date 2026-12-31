// Harmonies: a printed board with stacks of discs, and the cards beside it, read from one or two photos.
self.game = {
  common: ['follow.py'],
  scripts: ['kernels.js'],
  code: ['geometry', 'height', 'occlusion_probe', 'point_light', 'shadow_probe', 'two_stage', 'wall_probe', 'forward_probe', 'grid_probe', 'detector'].map(n => `harmonies_${n}.py`).concat('core.py', 'batch.py', 'stand.py', 'lit.py', 'shadowlen.py', 'near.py', 'ownshade.py', 'sideway.py', 'shadowend.py', 'frontwalk.py', 'pair.py', 'wholeboard.py', 'capture.py', 'under.py', 'harmonies_pair_features.py', 'harmonies_pair_score.py', 'alike.py', 'sidenames.py', 'prints.py', 'veil.py', 'suspect.py', 'quick.py', 'card_table.py', 'card_pose.py', 'card_digit.py', 'card_whole.py', 'card_spirit.py', 'card_live.py'),
  data: ['numbers.bin', 'colours.bin', 'layers.bin', 'alike.bin', 'sides.bin'],
  start(py, data) {
    py.registerJsModule('kernels', readerKernels(() => py._module));
    py.pyimport('core').load(data['numbers.bin']);
    const capture = py.pyimport('capture');
    capture.load_colours(data['colours.bin']);
    py.pyimport('under').load(data['layers.bin']);
    py.pyimport('alike').load(data['alike.bin']);
    py.pyimport('sidenames').load(data['sides.bin']);
    py.runPython('import wholeboard; wholeboard.OPT.update(walk=1, front=.5)'); // newest reading: cell by cell from front to back
    const live = capture.live, cards = py.pyimport('card_live');
    const quick = py.pyimport('quick'); // how thoroughly to read: 'first' and 'second' photo, or 'full'
    return {
      live,
      answers: {
        // where the board lies
        final: ({ w, h, keep, pose, way }, px) => { if (way) quick.on(way); return { text: live.final(px, w, h, keep, pose ? JSON.stringify(pose) : '') }; },
        // colour and height on the last board (more: the same board again; export: for the other reader)
        stacks: ({ more, export: out }) => { const text = live.stacks(!more); if (!out) return { text }; const p = live.hand_over(), read = p.toJs ? p.toJs() : p; p.destroy?.(); return { text, read }; },
        // the last two read together, shown on photo `on`
        pair: ({ on }) => ({ text: live.pair(on) }),
        // the cards beside the board of this photo; pose: [side, H, [w, h]]
        cards: ({ w, h, pose }, px) => ({ text: cards.cards(px, w, h, JSON.stringify(pose)) }),
        // the board with the cards of one or two photos, for the app to count
        score: ({ read, tables, poses }) => ({ text: cards.points(JSON.stringify(read), JSON.stringify(tables), JSON.stringify(poses)) }),
      },
      take: read => live.take(read), // what the other reader has read
    };
  },
};
