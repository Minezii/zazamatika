const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const { randomBytes } = require('crypto');

const app = express();
const server = http.createServer(app);
const recoveryWindow = 20_000;
const io = new Server(server, {
    connectionStateRecovery: { maxDisconnectionDuration: recoveryWindow }
});

for (const [url, file] of Object.entries({
    '/': 'index.html', '/index.html': 'index.html',
    '/engine.js': 'engine.js', '/script.js': 'script.js', '/style.css': 'style.css'
})) {
    app.get(url, (req, res) => res.sendFile(path.join(__dirname, file)));
}

const rooms = new Map();
const roomCode = /^[A-Z0-9]{6}$/;
const nickname = value => typeof value === 'string' && value.trim().slice(0, 40) || 'Гость';

function closeRoom(room, message) {
    rooms.delete(room.id);
    for (const player of [room.host, room.guest].filter(Boolean)) {
        clearTimeout(player.timer);
        const client = io.sockets.sockets.get(player.id);
        if (!client) continue;
        client.emit('room_closed', message);
        client.leave(room.id);
        delete client.data.roomId;
    }
}

io.on('connection', socket => {
    const currentRoom = () => rooms.get(socket.data.roomId);
    const getPlayer = room => [room?.host, room?.guest].find(player => player?.id === socket.id);
    if (socket.recovered && socket.data.roomId) {
        const room = currentRoom();
        const player = getPlayer(room);
        if (player) {
            clearTimeout(player.timer);
            player.timer = null;
            io.to(room.id).emit('room_presence', { paused: Boolean(room.host.timer || room.guest?.timer) });
        } else {
            socket.leave(socket.data.roomId);
            delete socket.data.roomId;
            socket.emit('room_closed', 'Комната уже закрыта.');
        }
    }

    socket.on('create_room', (data, reply) => {
        if (typeof reply !== 'function') return;
        if (currentRoom()) return reply({ error: 'Сначала выйдите из текущей комнаты.' });
        let color = data?.color;
        if (!['w', 'b', 'random'].includes(color)) return reply({ error: 'Выберите цвет фигур.' });
        if (color === 'random') color = Math.random() < 0.5 ? 'w' : 'b';

        let id;
        do { id = randomBytes(3).toString('hex').toUpperCase(); } while (rooms.has(id));
        const host = { id: socket.id, color, name: nickname(data.nickname), timer: null };
        rooms.set(id, { id, host, guest: null, undoBy: null });
        socket.data.roomId = id;
        socket.join(id);
        reply({ roomId: id, color });
        io.to(id).emit('room_presence', { paused: false });
    });

    socket.on('join_room', (data, reply) => {
        if (typeof reply !== 'function') return;
        if (currentRoom()) return reply({ error: 'Сначала выйдите из текущей комнаты.' });
        const id = typeof data?.roomId === 'string' ? data.roomId.trim().toUpperCase() : '';
        if (!roomCode.test(id)) return reply({ error: 'Введите код из шести букв или цифр.' });
        const room = rooms.get(id);
        if (!room) return reply({ error: 'Комната не найдена.' });
        if (room.guest) return reply({ error: 'Комната уже заполнена.' });
        if (room.host.timer) return reply({ error: 'Хозяин комнаты переподключается. Попробуйте ещё раз.' });

        const color = room.host.color === 'w' ? 'b' : 'w';
        room.guest = { id: socket.id, color, name: nickname(data.nickname), timer: null };
        socket.data.roomId = id;
        socket.join(id);
        reply({ roomId: id, color });
        io.to(id).emit('game_started', {
            hostName: room.host.name, guestName: room.guest.name, hostColor: room.host.color
        });
    });

    function activeRoom(roomId) {
        const room = currentRoom();
        if (room?.id === roomId && room.guest && getPlayer(room)) return room;
    }
    socket.on('make_move', data => {
        const room = activeRoom(data?.roomId);
        if (room && data.move) socket.to(room.id).emit('opponent_move', data.move);
    });
    socket.on('use_ability', data => {
        const room = activeRoom(data?.roomId);
        if (room && typeof data.type === 'string') socket.to(room.id).emit('opponent_ability', data);
    });

    socket.on('request_undo', id => {
        const room = activeRoom(id);
        if (!room || room.undoBy) return;
        room.undoBy = socket.id;
        socket.to(room.id).emit('undo_requested');
    });
    for (const [event, result] of [['accept_undo', 'undo_accepted'], ['reject_undo', 'undo_rejected']]) {
        socket.on(event, id => {
            const room = activeRoom(id);
            if (!room?.undoBy || room.undoBy === socket.id) return;
            room.undoBy = null;
            io.to(room.id).emit(result);
        });
    }

    socket.on('leave_room', () => {
        const room = currentRoom();
        if (getPlayer(room)) closeRoom(room, 'Сетевой матч завершён: один из игроков вышел.');
    });
    socket.on('disconnect', reason => {
        const room = currentRoom();
        const player = getPlayer(room);
        if (!player) return;
        if (reason === 'client namespace disconnect') {
            closeRoom(room, 'Соперник вышел из комнаты.');
            return;
        }
        player.timer = setTimeout(() => closeRoom(room, 'Время на восстановление связи истекло. Комната закрыта.'), recoveryWindow);
        socket.to(room.id).emit('room_presence', { paused: true });
    });
});

const port = Number(process.env.PORT ?? 3000);
server.listen(port, process.env.HOST, () => {
    console.log(`Server listening on http://localhost:${server.address().port}`);
});
