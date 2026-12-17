const assert = require('node:assert/strict');
const test = require('node:test');
const Chess = require('../engine');

const startingBoard = 'r3k2r/8/8/8/8/8/8/R3K2R';
const hasCastle = (game, flag) => game.moves({ verbose: true }).some(move => move.flags === flag);

for (const color of ['w', 'b']) {
    const rank = color === 'w' ? '1' : '8';
    const enemy = color === 'w' ? 'b' : 'w';
    const setup = (rights = 'KQkq') => {
        const game = new Chess();
        game.load(`${startingBoard} ${color} ${rights} - 0 1`);
        return game;
    };

    for (const [flag, corner, kingTo, rookTo, blocked, enemyKnight] of [
        ['k', 'h', 'g', 'f', 'f', color === 'w' ? 'h2' : 'h7'],
        ['q', 'a', 'c', 'd', 'b', color === 'w' ? 'b2' : 'b7'],
    ]) {
        const from = `e${rank}`;
        const to = `${kingTo}${rank}`;
        const rookHome = `${corner}${rank}`;

        test(`${color} castles ${flag} with the proper home rook`, () => {
            const game = setup();
            assert.ok(hasCastle(game, flag));
            assert.equal(game.move({ from, to })?.flags, flag);
            assert.deepEqual(game.get(to), { type: 'k', color });
            assert.deepEqual(game.get(`${rookTo}${rank}`), { type: 'r', color });
            assert.equal(game.get(rookHome), null);
        });

        test(`${color} cannot castle ${flag} with a missing or wrong home rook`, () => {
            for (const replacement of [
                null, { type: 'n', color }, { type: 'r', color: enemy },
            ]) {
                const game = setup();
                game.remove(rookHome);
                if (replacement) game.put(replacement, rookHome);
                const fen = game.fen();
                assert.equal(hasCastle(game, flag), false);
                assert.equal(game.move({ from, to }), null);
                assert.equal(game.fen(), fen);
                if (replacement?.color !== enemy) {
                    assert.ok(hasCastle(game, flag === 'k' ? 'q' : 'k'));
                }
            }
        });

        test(`${color} cannot castle ${flag} without rights, through a piece, or through check`, () => {
            assert.equal(hasCastle(setup('-'), flag), false);
            const blockedGame = setup();
            blockedGame.put({ type: 'n', color }, `${blocked}${rank}`);
            assert.equal(hasCastle(blockedGame, flag), false);
            const attackedGame = setup();
            attackedGame.put({ type: 'n', color: enemy }, enemyKnight);
            assert.equal(attackedGame.in_check(), false);
            assert.equal(hasCastle(attackedGame, flag), false);
        });
    }

    test(`${color} cannot castle with its king off the home square`, () => {
        const game = setup();
        game.put(game.remove(`e${rank}`), color === 'w' ? 'e2' : 'e7');
        assert.equal(hasCastle(game, 'k'), false);
        assert.equal(hasCastle(game, 'q'), false);
    });
}

test('removing the only home rook does not let castling recreate it', () => {
    const game = new Chess();
    game.load('4k3/8/8/8/8/8/8/4K2R w K - 0 1');
    assert.ok(hasCastle(game, 'k'));
    game.remove('h1');
    assert.equal(game.move({ from: 'e1', to: 'g1' }), null);
    assert.equal(game.get('f1'), null);
});
