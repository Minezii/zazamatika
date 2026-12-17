const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const Chess = require('../engine');

test('black transforms in place, advances clocks and keeps castling rights; engine undo is exact', () => {
    const before = 'r3k2r/7p/8/8/4P3/8/8/R3K2R b Kq e3 7 12';
    const game = new Chess(before);
    game._debug = false;
    assert.equal(game.transformPawnToBishop('e4'), null);
    assert.equal(game.transformPawnToBishop('h8'), null);
    assert.equal(game.fen(), before);
    const change = game.transformPawnToBishop('h7');
    assert.equal(change.abilityType, 'pawn_change');
    const after = 'r3k2r/7b/8/8/4P3/8/8/R3K2R w Kq - 0 13';
    assert.equal(game.fen(), after);
    assert.ok(game.move({ from: 'e4', to: 'e5' }));
    assert.ok(game.undo());
    assert.equal(game.fen(), after);
    assert.equal(game.undo(), change);
    assert.equal(game.fen(), before);
    assert.deepEqual(game.history(), []);
});

function client(color) {
    const el = () => ({
        style: {}, dataset: {}, classList: { add() {}, remove() {}, contains() { return false; } },
        addEventListener() {}, appendChild() {}, remove() {}
    });
    const ctx = vm.createContext({
        Chess: class extends Chess { constructor() { super(); this._debug = false; } }, window: { addEventListener() {} }, console: { log() {} },
        document: { getElementById: el, createElement: el, querySelector: () => null },
        localStorage: { getItem: () => null }, setTimeout() {},
        color, sends: []
    });
    const run = text => vm.runInContext(text, ctx);
    run(fs.readFileSync(path.join(__dirname, '../script.js'), 'utf8'));
    run(`game._debug = false;
        isMultiplayer = true; myColor = color; currentRoomId = 'room01';
        socket = { connected: true, emit: (...args) => sends.push(args) };
        makeMove('e2', 'e4', undefined, false);
        makeMove('d7', 'd5', undefined, false);
        moraleMap.e4 = 10; moraleMap.a2 = 4;
        appetiteMap.e4 = 8; appetiteMap.a2 = 4;
        immortalSquares.e4 = 2; immortalSquares.d8 = 3; xrayBishop = "f1";`);
    return {
        run,
        state: () => JSON.parse(run(`JSON.stringify({
            fen: game.fen(), appetiteMap, moraleMap, immortalSquares, xrayBishop, index: currentHistoryIndex
        })`)),
        history: () => JSON.parse(run('JSON.stringify(historyMoves)')),
        sends: () => JSON.parse(run('JSON.stringify(sends)'))
    };
}

test('host and peer share the typed transform, browse snapshots, and undo an ordinary reply', () => {
    const local = client('w');
    const peer = client('b');
    const before = local.state();
    assert.deepEqual(peer.state(), before);
    assert.equal(peer.run("activateAbility('e4')"), false);
    assert.equal(peer.run("applyOpponentAbility({ type: 'pawn_change', square: 'e4', pieceType: 'q' })"), false);
    assert.deepEqual(peer.state(), before);
    assert.equal(local.run("activateAbility('e4')"), true);
    const event = ['use_ability', { type: 'pawn_change', square: 'e4', pieceType: 'b', roomId: 'room01' }];
    assert.deepEqual(local.sends(), [event]);
    assert.equal(peer.run(`applyOpponentAbility(${JSON.stringify(event[1])})`), true);
    assert.deepEqual(peer.sends(), []);
    assert.equal(peer.run(`applyOpponentAbility(${JSON.stringify(event[1])})`), false);
    const after = local.state();
    assert.deepEqual(peer.state(), after);
    assert.deepEqual(peer.history(), local.history());
    assert.equal(local.history().at(-1).abilityType, 'pawn_change');
    assert.equal(after.fen, 'rnbqkbnr/ppp1pppp/8/3p4/4B3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2');
    assert.equal(after.appetiteMap.e4, 3);
    assert.equal(after.moraleMap.e4, 0);
    assert.equal(after.immortalSquares.e4, 1);

    for (const app of [local, peer]) {
        assert.equal(app.run("makeMove('g8', 'f6', undefined, false)"), true);
        const reply = app.state();
        assert.match(reply.fen, / w KQkq - 1 3$/);
        app.run('jumpToHistory(1)');
        assert.deepEqual(app.state(), before);
        app.run('jumpToHistory(2)');
        assert.deepEqual(app.state(), after);
        app.run('jumpToHistory(3)');
        assert.deepEqual(app.state(), reply);
        app.run('performUndo()');
        assert.deepEqual(app.state(), after);
        app.run('performUndo()');
        assert.deepEqual(app.state(), before);
        assert.equal(app.history().length, 2);
    }
});

test('solo undo from older history removes only the last committed move', () => {
    const app = client('w');
    app.run('isMultiplayer = false');
    assert.equal(app.run("activateAbility('e4')"), true);
    const after = app.state();
    const historyAfterAbility = app.history();
    assert.equal(app.run("makeMove('g8', 'f6')"), true);
    app.run('jumpToHistory(0)');
    assert.equal(app.state().index, 0);
    app.run('performUndo()');
    assert.deepEqual(app.state(), after);
    assert.deepEqual(app.history(), historyAfterAbility);
    assert.equal(app.history().at(-1).abilityType, 'pawn_change');
});
