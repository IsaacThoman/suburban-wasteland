const { test, before, afterEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { io: connect } = require('socket.io-client');
const io = require('../main');

let url;
before(async () => {
    const server = io.httpServer;
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    url = 'http://127.0.0.1:' + server.address().port;
});

afterEach(() => io.disconnectSockets(true));
after(() => io.close());

async function join(t, transport = 'websocket') {
    const client = connect(url, { transports: [transport], reconnection: false });
    t.after(() => client.disconnect());
    await once(client, 'connect');
    return client;
}

async function nextState(client, matches) {
    while (true) {
        const [state] = await once(client, 'gameStateUpdate');
        if (matches(state)) return state;
    }
}

const player = {
    x: 2065, y: 580, dir: Math.PI, playerNum: 12345, team: 0, name: 'Blue',
    lives: 3, inPain: false, crouching: false, weaponHeld: 1, isACactus: false,
    killCount: 0, deathCount: 0, licks: 0
};

test('serves the game and its Socket.IO client', async () => {
    const page = await fetch(url);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /id="gameCanvas"/);
    for (const path of ['/socket.io/socket.io.js', '/game.js', '/socketStuff.js']) {
        const response = await fetch(url + path);
        assert.equal(response.status, 200);
        assert.match(response.headers.get('content-type'), /javascript/);
        await response.text();
    }
});

test('two players can join, update, capture and reconnect', { timeout: 5000 }, async t => {
    const first = await join(t);
    first.emit('requestTeamAssign');
    assert.deepEqual(await once(first, 'teamAssign'), [0]);
    first.emit('playerData', player);
    await nextState(first, state => state.playerData.length === 1);

    const second = await join(t, 'polling');
    second.emit('requestTeamAssign');
    assert.deepEqual(await once(second, 'teamAssign'), [1]);
    const other = { ...player, playerNum: 54321, team: 1, name: 'Red', x: 265 };
    second.emit('playerData', other);
    await nextState(first, state => state.playerData.length === 2);

    first.emit('playerData', { ...player, x: 175, y: 585 });
    const [pickup] = await once(second, 'cactusTaken');
    assert.equal(pickup.player.playerNum, player.playerNum);
    first.emit('playerData', player);
    assert.deepEqual(await once(second, 'pointGiven'), [0]);
    first.emit('playerData', { ...player, isACactus: true, x: 2000 });
    const scored = await nextState(second, state => state.playerData.some(p => p.x === 2000));
    assert.equal(scored.playerData.find(p => p.x === 2000).isACactus, false);
    assert.deepEqual(scored.cactusTaken, [false, false]);

    second.disconnect();
    await nextState(first, state => state.playerData.length === 1);
    const returning = await join(t);
    returning.emit('playerData', other);
    await nextState(first, state => state.playerData.some(p => p.playerNum === other.playerNum));
});

test('rejects invalid updates and protects active player identities', { timeout: 5000 }, async t => {
    const first = await join(t);
    const second = await join(t);
    first.emit('playerData', { ...player, extra: 'ignore', lastUploadTime: -1 });
    await nextState(second, state => state.playerData.some(p => p.playerNum === player.playerNum));

    first.emit('playerData', null);
    first.emit('playerData', []);
    for (const invalid of [{ x: null }, { name: null }, { team: 2 }, { dir: '0' }]) {
        first.emit('playerData', { ...player, ...invalid });
    }
    first.emit('playerData', { ...player, playerNum: 11111 });
    second.emit('playerData', { ...player, name: 'Duplicate' });
    second.emit('playerData', { ...player, playerNum: 22222, name: 'a'.repeat(101) });

    const shots = [];
    second.on('playerShot', target => shots.push(target));
    first.emit('playerShot', {});
    first.emit('playerShot', 99999);
    first.emit('playerShot', player.playerNum);
    await once(second, 'playerShot');
    assert.deepEqual(shots, [player.playerNum]);

    const { playerData } = await nextState(second, state => state.playerData.some(p => p.playerNum === 22222));
    assert.equal(playerData.length, 2);
    const original = playerData.find(p => p.playerNum === player.playerNum);
    assert.ok(original.lastUploadTime > 0);
    assert.deepEqual(original, { ...player, lastUploadTime: original.lastUploadTime });
    assert.equal(playerData.find(p => p.playerNum === 22222).name, 'Michael Frederick Krol');
});
