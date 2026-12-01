const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const db = require('./database');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Servir archivos estáticos del cliente (HTML, CSS, JS)
app.use(express.static(path.join(__dirname, 'public')));

// Endpoint REST informativo para inspeccionar el estado del servidor
app.get('/api/status', (req, res) => {
    res.json({
        game: 'Mini Hay Day Network Prototype',
        protocol: 'WebSockets (Socket.IO over TCP) + HTTP REST',
        connectedFarmers: Object.keys(onlineUsers),
        activeListings: db.getActiveMarket().length
    });
});

// Registro de usuarios conectados: { username: socketId }
const onlineUsers = {};

io.on('connection', (socket) => {
    console.log(`[RED] Nuevo cliente conectado: ${socket.id}`);

    // 1. Autenticación / Registro de granjero
    socket.on('login', (username) => {
        const cleanName = String(username || '').trim();
        if (!cleanName) return socket.emit('error_msg', 'Ingresa un nombre de granjero válido.');

        socket.username = cleanName;
        onlineUsers[cleanName] = socket.id;

        // Cargar o crear estado persistente desde SQLite
        const playerState = db.getOrCreatePlayer(cleanName);
        const market = db.getActiveMarket();

        // Enviar estado inicial al cliente recién conectado
        socket.emit('init_state', {
            player: playerState,
            market,
            crops: db.CROPS,
            onlineFarmers: Object.keys(onlineUsers)
        });

        // Notificar a todos los granjeros conectados (Broadcast)
        io.emit('online_update', Object.keys(onlineUsers));
        io.emit('chat_message', {
            system: true,
            text: `🚜 ¡${cleanName} ha entrado al vecindario!`,
            time: new Date().toLocaleTimeString()
        });
    });

    // 2. Evento de red: Sembrar cultivo
    socket.on('plant', ({ plotIndex, crop }) => {
        if (!socket.username) return;
        try {
            const updatedPlayer = db.plantCrop(socket.username, plotIndex, crop);
            socket.emit('player_update', updatedPlayer);
        } catch (err) {
            socket.emit('error_msg', err.message);
        }
    });

    // 3. Evento de red: Cosechar cultivo
    socket.on('harvest', ({ plotIndex }) => {
        if (!socket.username) return;
        try {
            const updatedPlayer = db.harvestCrop(socket.username, plotIndex);
            socket.emit('player_update', updatedPlayer);
        } catch (err) {
            socket.emit('error_msg', err.message);
        }
    });

    // 4. Evento de red: Publicar en el Puesto de Venta (Broadcast del mercado)
    socket.on('sell_market', ({ crop, quantity, price }) => {
        if (!socket.username) return;
        try {
            const result = db.listOnMarket(
                socket.username,
                crop,
                parseInt(quantity, 10),
                parseInt(price, 10)
            );
            socket.emit('player_update', result.player);
            // Difundir el nuevo catálogo del mercado a TODOS los clientes conectados
            io.emit('market_update', result.market);
            io.emit('chat_message', {
                system: true,
                text: `🏪 ${socket.username} puso a la venta ${quantity}x ${db.CROPS[crop].name} por ${price} monedas.`,
                time: new Date().toLocaleTimeString()
            });
        } catch (err) {
            socket.emit('error_msg', err.message);
        }
    });

    // 5. Evento de red: Comprar del Puesto de Venta (Sincronización Buyer + Seller + Broadcast)
    socket.on('buy_market', ({ itemId }) => {
        if (!socket.username) return;
        try {
            const result = db.buyFromMarket(socket.username, itemId);

            // Actualizar estado del comprador
            socket.emit('player_update', result.buyerState);

            // Si el vendedor está conectado en este momento, actualizar sus monedas en tiempo real
            const sellerSocketId = onlineUsers[result.soldItem.seller];
            if (sellerSocketId) {
                io.to(sellerSocketId).emit('player_update', result.sellerState);
                io.to(sellerSocketId).emit('toast_msg', `💰 ¡${socket.username} compró tu ${db.CROPS[result.soldItem.crop].name} (+${result.soldItem.price} monedas)!`);
            }

            // Actualizar mercado global para todos
            io.emit('market_update', result.market);
            io.emit('chat_message', {
                system: true,
                text: `🤝 ${socket.username} compró ${result.soldItem.quantity}x ${db.CROPS[result.soldItem.crop].name} a ${result.soldItem.seller}.`,
                time: new Date().toLocaleTimeString()
            });
        } catch (err) {
            socket.emit('error_msg', err.message);
        }
    });

    // 6. Evento de red: Chat del vecindario
    socket.on('send_chat', (msg) => {
        if (!socket.username || !msg.trim()) return;
        io.emit('chat_message', {
            sender: socket.username,
            text: msg.trim(),
            time: new Date().toLocaleTimeString()
        });
    });

    // 7. Desconexión del cliente
    socket.on('disconnect', () => {
        if (socket.username) {
            console.log(`[RED] Granjero desconectado: ${socket.username}`);
            delete onlineUsers[socket.username];
            io.emit('online_update', Object.keys(onlineUsers));
            io.emit('chat_message', {
                system: true,
                text: `👋 ${socket.username} salió de su granja (progreso guardado).`,
                time: new Date().toLocaleTimeString()
            });
        }
    });
});

const PORT = 3000;
server.listen(PORT, () => {
    console.log(`🌾 Servidor Mini Hay Day corriendo en http://localhost:${PORT}`);
});