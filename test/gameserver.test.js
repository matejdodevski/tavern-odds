import test from 'node:test';
import assert from 'node:assert/strict';
import { lastGameServer } from '../src/gameserver.js';

const line = (address, reconnecting) =>
  `I 20:39:21.6666944 Network.GotoGameServe() - address= ${address}, game=7611, client=59198175, spectateKey=abc reconnecting=${reconnecting}`;

test('reads the game server Hearthstone connected to', () => {
  const log = [
    'I 20:39:21.6666944 GameMgr.ChangeFindGameState() - state: SERVER_GAME_CONNECTING, previous state: BNET_QUEUE_UPDATED',
    'I 20:39:21.6666944 Network.GotoGameServe() - gameConnectionDisconnected True, IsRestoringGameState: False',
    line('5.42.177.85:1119', 'False'),
    'I 20:39:26.3856813 Network.OnGameServerConnectEvent() - Connected to game server with error code ERROR_OK',
  ].join('\r\n');
  assert.equal(lastGameServer(log), '5.42.177.85:1119');
});

test('the latest connection wins, so a new game or a reconnect is followed', () => {
  assert.equal(lastGameServer([line('5.42.177.85:1119', 'False'), line('5.42.180.2:3724', 'True')].join('\n')), '5.42.180.2:3724');
});

test('no server named means none, never a guess', () => {
  assert.equal(lastGameServer(''), null);
  assert.equal(lastGameServer('I 20:38:24.5 GameMgr.ChangeFindGameState() - state: CLIENT_STARTED'), null);
});
