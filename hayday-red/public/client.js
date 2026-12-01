const socket = io();

let currentPlayer = null;
let selectedCrop = 'wheat';
let cropsCatalog = {};

// Elementos del DOM
const loginScreen = document.getElementById('login-screen');
const gameContainer = document.getElementById('game-container');
const usernameInput = document.getElementById('username-input');
const loginBtn = document.getElementById('login-btn');
const netLogs = document.getElementById('net-logs');

// Helper para registrar tráfico de red en pantalla (para análisis y exposición)
function logNetwork(direction, event, payload) {
    const div = document.createElement('div');
    const time = new Date().toLocaleTimeString();
    const dataStr = payload ? JSON.stringify(payload).slice(0, 75) : '';
    div.textContent = `[${time}] ${direction} "${event}" ${dataStr}`;
    netLogs.prepend(div);
}

function showToast(msg) {
    const toast = document.getElementById('toast');
    toast.textContent = msg;
    toast.classList.remove('hidden');
    setTimeout(() => toast.classList.add('hidden'), 3500);
}

// Login
loginBtn.addEventListener('click', () => {
    const name = usernameInput.value.trim();
    if (!name) return;
    logNetwork('EMIT ->', 'login', { username: name });
    socket.emit('login', name);
});

// Selección de semilla
document.querySelectorAll('.seed-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        document.querySelectorAll('.seed-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        selectedCrop = btn.dataset.crop;
    });
});

// Eventos recibidos desde el Servidor
socket.on('init_state', (data) => {
    logNetwork('ON <-', 'init_state', { user: data.player.username, coins: data.player.coins });
    currentPlayer = data.player;
    cropsCatalog = data.crops;
    loginScreen.classList.add('hidden');
    gameContainer.classList.remove('hidden');
    renderPlayer();
    renderMarket(data.market);
    renderOnline(data.onlineFarmers);
});

socket.on('player_update', (player) => {
    logNetwork('ON <-', 'player_update', { coins: player.coins });
    currentPlayer = player;
    renderPlayer();
});

socket.on('market_update', (market) => {
    logNetwork('ON <-', 'market_update', { items: market.length });
    renderMarket(market);
});

socket.on('online_update', (farmers) => {
    logNetwork('ON <-', 'online_update', farmers);
    renderOnline(farmers);
});

socket.on('chat_message', (msg) => {
    const box = document.getElementById('chat-messages');
    const div = document.createElement('div');
    div.className = msg.system ? 'chat-msg system' : 'chat-msg';
    div.textContent = msg.system ? `[${msg.time}] ${msg.text}` : `[${msg.time}] ${msg.sender}: ${msg.text}`;
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
});

socket.on('toast_msg', (msg) => showToast(msg));
socket.on('error_msg', (msg) => showToast(`⚠️ ${msg}`));

// Renderizar inventario y parcelas
function renderPlayer() {
    if (!currentPlayer) return;
    document.getElementById('display-username').textContent = currentPlayer.username;
    document.getElementById('display-coins').textContent = currentPlayer.coins;
    document.getElementById('inv-wheat').textContent = currentPlayer.wheat;
    document.getElementById('inv-corn').textContent = currentPlayer.corn;
    document.getElementById('inv-carrot').textContent = currentPlayer.carrot;

    const grid = document.getElementById('plots-grid');
    grid.innerHTML = '';

    currentPlayer.plots.forEach(plot => {
        const div = document.createElement('div');
        div.className = 'plot';

        if (!plot.crop) {
            div.innerHTML = `<strong>Parcela #${plot.plot_index + 1}</strong><small>Clic para sembrar ${cropsCatalog[selectedCrop]?.name || ''}</small>`;
            div.onclick = () => {
                logNetwork('EMIT ->', 'plant', { plotIndex: plot.plot_index, crop: selectedCrop });
                socket.emit('plant', { plotIndex: plot.plot_index, crop: selectedCrop });
            };
        } else {
            const remaining = Math.ceil((plot.ready_at - Date.now()) / 1000);
            if (remaining > 0) {
                div.classList.add('growing');
                div.innerHTML = `<strong>${cropsCatalog[plot.crop].name}</strong><span>Creciendo: ${remaining}s</span>`;
            } else {
                div.classList.add('ready');
                div.innerHTML = `<strong>${cropsCatalog[plot.crop].name}</strong><span>✨ ¡LISTO! Clic para cosechar</span>`;
                div.onclick = () => {
                    logNetwork('EMIT ->', 'harvest', { plotIndex: plot.plot_index });
                    socket.emit('harvest', { plotIndex: plot.plot_index });
                };
            }
        }
        grid.appendChild(div);
    });
}

// Actualizar contadores visuales de parcelas cada segundo
setInterval(() => {
    if (currentPlayer) renderPlayer();
}, 1000);

// Renderizar Puesto de Venta Global
function renderMarket(market) {
    const list = document.getElementById('market-list');
    if (!market.length) {
        list.innerHTML = '<p style="color:#777; text-align:center;">No hay productos en venta ahora mismo.</p>';
        return;
    }
    list.innerHTML = '';
    market.forEach(item => {
        const row = document.createElement('div');
        row.className = 'market-item';
        const isMine = currentPlayer && item.seller === currentPlayer.username;
        row.innerHTML = `
      <div>
        <strong>${item.quantity}x ${cropsCatalog[item.crop]?.name || item.crop}</strong>
        <div style="font-size:0.82rem; color:#555;">Vendedor: ${item.seller}</div>
      </div>
      <button class="buy-btn" ${isMine ? 'disabled' : ''}>
        ${isMine ? 'Tu puesto' : `Comprar (${item.price} 💰)`}
      </button>
    `;
        if (!isMine) {
            row.querySelector('button').onclick = () => {
                logNetwork('EMIT ->', 'buy_market', { itemId: item.id });
                socket.emit('buy_market', { itemId: item.id });
            };
        }
        list.appendChild(row);
    });
}

function renderOnline(farmers) {
    document.getElementById('online-count').textContent = farmers.length;
    document.getElementById('online-list').textContent = `Conectados: ${farmers.join(', ')}`;
}

// Formulario de venta
document.getElementById('sell-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const crop = document.getElementById('sell-crop').value;
    const quantity = document.getElementById('sell-qty').value;
    const price = document.getElementById('sell-price').value;
    logNetwork('EMIT ->', 'sell_market', { crop, quantity, price });
    socket.emit('sell_market', { crop, quantity, price });
});

// Formulario de chat
document.getElementById('chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('chat-input');
    if (!input.value.trim()) return;
    logNetwork('EMIT ->', 'send_chat', { text: input.value });
    socket.emit('send_chat', input.value);
    input.value = '';
});