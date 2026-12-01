const Database = require('better-sqlite3');
const path = require('path');

// Creamos o abrimos el archivo de base de datos SQLite
const db = new Database(path.join(__dirname, 'hayday.db'));
db.pragma('journal_mode = WAL'); // Mejora la concurrencia de lectura/escritura

// 1. Creación de tablas para persistencia del juego
db.exec(`
  CREATE TABLE IF NOT EXISTS players (
    username TEXT PRIMARY KEY,
    coins INTEGER NOT NULL DEFAULT 100,
    wheat INTEGER NOT NULL DEFAULT 4,
    corn INTEGER NOT NULL DEFAULT 2,
    carrot INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS plots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL,
    plot_index INTEGER NOT NULL,
    crop TEXT DEFAULT NULL,
    ready_at INTEGER DEFAULT NULL,
    UNIQUE(username, plot_index),
    FOREIGN KEY(username) REFERENCES players(username)
  );

  CREATE TABLE IF NOT EXISTS market (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    seller TEXT NOT NULL,
    crop TEXT NOT NULL,
    quantity INTEGER NOT NULL,
    price INTEGER NOT NULL,
    sold INTEGER NOT NULL DEFAULT 0,
    buyer TEXT DEFAULT NULL,
    created_at INTEGER NOT NULL
  );
`);

// Catálogo de cultivos con tiempos de crecimiento (en segundos)
const CROPS = {
    wheat: { name: 'Trigo 🌾', growTime: 10, seedCost: 1 },
    corn: { name: 'Maíz 🌽', growTime: 20, seedCost: 2 },
    carrot: { name: 'Zanahoria 🥕', growTime: 30, seedCost: 3 }
};

// Obtener o registrar un granjero nuevo con 6 parcelas iniciales
function getOrCreatePlayer(username) {
    let player = db.prepare('SELECT * FROM players WHERE username = ?').get(username);
    if (!player) {
        const insertPlayer = db.prepare('INSERT INTO players (username) VALUES (?)');
        const insertPlot = db.prepare('INSERT INTO plots (username, plot_index) VALUES (?, ?)');

        const createTx = db.transaction((user) => {
            insertPlayer.run(user);
            for (let i = 0; i < 6; i++) {
                insertPlot.run(user, i);
            }
        });
        createTx(username);
        player = db.prepare('SELECT * FROM players WHERE username = ?').get(username);
    }

    const plots = db.prepare('SELECT plot_index, crop, ready_at FROM plots WHERE username = ? ORDER BY plot_index').all(username);
    return { ...player, plots };
}

// Sembrar en una parcela (validación autoritativa en el servidor)
function plantCrop(username, plotIndex, crop) {
    if (!CROPS[crop]) throw new Error('Cultivo inválido');
    const player = db.prepare('SELECT * FROM players WHERE username = ?').get(username);
    const plot = db.prepare('SELECT * FROM plots WHERE username = ? AND plot_index = ?').get(username, plotIndex);

    if (!plot || plot.crop !== null) throw new Error('La parcela ya está ocupada');
    if (player[crop] < 1) throw new Error('No tienes semillas suficientes en el granero');

    const readyAt = Date.now() + CROPS[crop].growTime * 1000;

    const tx = db.transaction(() => {
        db.prepare(`UPDATE players SET ${crop} = ${crop} - 1 WHERE username = ?`).run(username);
        db.prepare('UPDATE plots SET crop = ?, ready_at = ? WHERE username = ? AND plot_index = ?')
            .run(crop, readyAt, username, plotIndex);
    });
    tx();

    return getOrCreatePlayer(username);
}

// Cosechar una parcela (el servidor verifica que el reloj real ya superó ready_at)
function harvestCrop(username, plotIndex) {
    const plot = db.prepare('SELECT * FROM plots WHERE username = ? AND plot_index = ?').get(username, plotIndex);
    if (!plot || !plot.crop) throw new Error('No hay nada sembrado aquí');
    if (Date.now() < plot.ready_at) throw new Error('El cultivo aún no está listo');

    const harvestedCrop = plot.crop;
    // En Hay Day al cosechar recibes 2 unidades por cada semilla sembrada
    const tx = db.transaction(() => {
        db.prepare(`UPDATE players SET ${harvestedCrop} = ${harvestedCrop} + 2 WHERE username = ?`).run(username);
        db.prepare('UPDATE plots SET crop = NULL, ready_at = NULL WHERE username = ? AND plot_index = ?')
            .run(username, plotIndex);
    });
    tx();

    return getOrCreatePlayer(username);
}

// Publicar productos en el Puesto de Venta (Roadside Shop)
function listOnMarket(seller, crop, quantity, price) {
    if (!CROPS[crop]) throw new Error('Producto inválido');
    if (quantity <= 0 || price <= 0) throw new Error('Cantidad y precio deben ser mayores a 0');

    const player = db.prepare('SELECT * FROM players WHERE username = ?').get(seller);
    if (player[crop] < quantity) throw new Error('No tienes suficiente inventario para vender');

    const tx = db.transaction(() => {
        db.prepare(`UPDATE players SET ${crop} = ${crop} - ? WHERE username = ?`).run(quantity, seller);
        db.prepare('INSERT INTO market (seller, crop, quantity, price, created_at) VALUES (?, ?, ?, ?, ?)')
            .run(seller, crop, quantity, price, Date.now());
    });
    tx();

    return {
        player: getOrCreatePlayer(seller),
        market: getActiveMarket()
    };
}

// Comprar un producto del Puesto de Venta (Transacción atómica anti-duplicación)
function buyFromMarket(buyer, itemId) {
    const buyTx = db.transaction(() => {
        const item = db.prepare('SELECT * FROM market WHERE id = ? AND sold = 0').get(itemId);
        if (!item) throw new Error('El producto ya fue vendido por otro granjero');
        if (item.seller === buyer) throw new Error('No puedes comprar tu propio producto');

        const buyerData = db.prepare('SELECT * FROM players WHERE username = ?').get(buyer);
        if (buyerData.coins < item.price) throw new Error('No tienes suficientes monedas');

        // Transferir monedas y productos atómicamente
        db.prepare('UPDATE players SET coins = coins - ?, ' + item.crop + ' = ' + item.crop + ' + ? WHERE username = ?')
            .run(item.price, item.quantity, buyer);
        db.prepare('UPDATE players SET coins = coins + ? WHERE username = ?')
            .run(item.price, item.seller);
        db.prepare('UPDATE market SET sold = 1, buyer = ? WHERE id = ?')
            .run(buyer, itemId);

        return item;
    });

    const soldItem = buyTx();
    return {
        soldItem,
        buyerState: getOrCreatePlayer(buyer),
        sellerState: getOrCreatePlayer(soldItem.seller),
        market: getActiveMarket()
    };
}

function getActiveMarket() {
    return db.prepare('SELECT * FROM market WHERE sold = 0 ORDER BY created_at DESC').all();
}

module.exports = {
    CROPS,
    getOrCreatePlayer,
    plantCrop,
    harvestCrop,
    listOnMarket,
    buyFromMarket,
    getActiveMarket
};