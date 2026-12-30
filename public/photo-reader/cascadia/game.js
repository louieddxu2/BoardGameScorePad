// Cascadia: tiles laid loosely on the table, read from one photo.
self.game = {
  common: ['follow.py'],
  code: ['cascadia.py', 'cascadia_live.py'],
  data: ['cascadia.bin'],
  start(py, data) {
    const tiles = py.pyimport('cascadia');
    tiles.load(data['cascadia.bin']);
    return {
      live: py.pyimport('cascadia_live').live,
      // every tile and token of the board (pose: what the preview knew of it)
      answers: { tiles: ({ w, h, pose }, px) => ({ text: tiles.ask(px, w, h, pose ? JSON.stringify(pose) : '') }) },
    };
  },
};
