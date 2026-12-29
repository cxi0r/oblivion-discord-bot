const { Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, EmbedBuilder, PermissionsBitField, ChannelType, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const express = require('express');
const fetch = require('node-fetch');
const fs = require('fs');
const path = require('path');

// ============================================================
//  CONFIGURACIÓN DE ENTORNO
// ============================================================
const TOKEN = process.env.TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;
const GUILD_ID = process.env.GUILD_ID;
const API_URL = process.env.API_URL || 'https://oblivionhub.xyz';
const ALLOWED_CHANNEL_ID = process.env.ALLOWED_CHANNEL_ID || '1527591255029321759';
// Eliminamos WEBHOOK_CATEGORY_ID fija
const MAX_CHANNELS_PER_CATEGORY = 50; // Nuevo límite por categoría
const BOT_OWNER_ID = '1427070113017761833';
const PORT = process.env.PORT || 10000;

// ============================================================
//  PERSISTENCIA EN ARCHIVO JSON
// ============================================================
const DATA_FILE = path.join(__dirname, 'webhooks.json');

function loadWebhooks() {
    try {
        if (fs.existsSync(DATA_FILE)) {
            const data = fs.readFileSync(DATA_FILE, 'utf8');
            return JSON.parse(data);
        }
    } catch (error) {
        console.error('Error loading webhooks:', error);
    }
    return {};
}

function saveWebhooks(webhooks) {
    try {
        fs.writeFileSync(DATA_FILE, JSON.stringify(webhooks, null, 2));
    } catch (error) {
        console.error('Error saving webhooks:', error);
    }
}

// ============================================================
//  LIMPIEZA DE CANALES PERSONALES SIN ACTIVIDAD DURANTE 20 DÍAS
// ============================================================
const WEBHOOK_INACTIVITY_MS = 20 * 24 * 60 * 60 * 1000;
const WEBHOOK_CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000;
const webhookRecentActivity = new Map();
let webhookCleanupRunning = false;

function isPersonalWebhookChannel(channel) {
    return channel?.guild?.id === GUILD_ID
        && channel.type === ChannelType.GuildText
        && /^webhook-\d+$/.test(channel.name)
        && channel.parent?.type === ChannelType.GuildCategory
        && /^webhook[ -]\d+$/.test(channel.parent.name)
        && channel.permissionOverwrites.cache.get(GUILD_ID)
            ?.deny.has(PermissionsBitField.Flags.ViewChannel);
}

function recordWebhookActivity(message) {
    if (!isPersonalWebhookChannel(message.channel)) return;
    const timestamp = Number(message.createdTimestamp);
    if (!Number.isFinite(timestamp)) return;
    webhookRecentActivity.set(message.channelId,
        Math.max(timestamp, webhookRecentActivity.get(message.channelId) || 0));
}

function snowflakeTimestamp(id) {
    if (!/^\d+$/.test(id || '')) return 0;
    return Number((BigInt(id) >> 22n) + 1420070400000n);
}

function webhookLastActivity(channel, latestMessage) {
    return Math.max(
        Number(channel.createdTimestamp) || 0,
        Number(latestMessage?.createdTimestamp) || 0,
        snowflakeTimestamp(latestMessage?.id),
        snowflakeTimestamp(channel.lastMessageId),
        webhookRecentActivity.get(channel.id) || 0
    );
}

function canInspectWebhookChannel(channel) {
    const permissions = channel.permissionsFor(client.user.id);
    return permissions?.has([
        PermissionsBitField.Flags.ViewChannel,
        PermissionsBitField.Flags.ReadMessageHistory,
        PermissionsBitField.Flags.ManageChannels
    ]);
}

async function isManagedWebhookChannel(channel) {
    // El registro sobrevive si hay volumen; los webhooks de Discord permiten
    // reconocer canales anteriores aunque Railway haya perdido el archivo local.
    const registered = Object.values(loadWebhooks())
        .some(data => data?.channelId === channel.id);
    if (registered) return true;
    const webhooks = await channel.fetchWebhooks();
    return webhooks.some(webhook => webhook.type === 1
        && webhook.channelId === channel.id && webhook.owner?.id === client.user.id);
}

function removeDeletedWebhookRegistration(channelId) {
    // Volver a leer aquí evita sobreescribir altas creadas mientras se consultaba Discord.
    const current = loadWebhooks();
    let changed = false;
    for (const [userId, data] of Object.entries(current)) {
        if (data?.channelId === channelId) {
            delete current[userId];
            changed = true;
        }
    }
    if (changed) saveWebhooks(current);
    webhookRecentActivity.delete(channelId);
}

async function cleanupInactiveWebhookChannels() {
    if (webhookCleanupRunning || !client.isReady()) return;
    webhookCleanupRunning = true;
    let deleted = 0;
    try {
        const guild = await client.guilds.fetch(GUILD_ID);
        const channels = await guild.channels.fetch();
        for (const channel of channels.values()) {
            if (!isPersonalWebhookChannel(channel)) continue;
            if (!Number.isFinite(channel.createdTimestamp)
                || Date.now() - channel.createdTimestamp < WEBHOOK_INACTIVITY_MS) continue;
            try {
                if (!canInspectWebhookChannel(channel)) continue;
                const latest = (await channel.messages.fetch({ limit: 1, cache: false })).first();
                if (Date.now() - webhookLastActivity(channel, latest) < WEBHOOK_INACTIVITY_MS) continue;
                if (!await isManagedWebhookChannel(channel)) continue;

                // Revalidar alcance, permisos y actividad justo antes de borrar.
                const fresh = await guild.channels.fetch(channel.id, { force: true });
                if (!isPersonalWebhookChannel(fresh) || !canInspectWebhookChannel(fresh)) continue;
                const confirmed = (await fresh.messages.fetch({ limit: 1, cache: false })).first();
                const lastActivity = webhookLastActivity(fresh, confirmed);
                if (!lastActivity || Date.now() - lastActivity < WEBHOOK_INACTIVITY_MS) continue;
                await fresh.delete('Limpieza automática: canal personal de webhook sin mensajes durante al menos 20 días');
                removeDeletedWebhookRegistration(fresh.id);
                deleted++;
                console.log('[Webhook cleanup] Canal inactivo eliminado', { channelId: fresh.id });
            } catch (error) {
                // Ante errores de lectura/permisos se conserva el canal.
                console.warn('[Webhook cleanup] Canal omitido', {
                    channelId: channel.id, code: error.code ?? null
                });
            }
        }
        console.log('[Webhook cleanup] Revisión terminada', { deleted });
    } catch (error) {
        console.warn('[Webhook cleanup] No se pudo completar la revisión', { code: error.code ?? null });
    } finally {
        webhookCleanupRunning = false;
    }
}

// ============================================================
//  LISTAS DE BRAINROTS (SECRET Y OG) - Completas
// ============================================================
const BRAINROTS_SECRET = [
            '1x1x1x1', '25', '67', 'Abyssaloco', 'Agarrini la Palini', 'Antonio',
            'Aquarino', 'Arcadopus', 'Arcadragon', 'Bacuru and Egguru', 'Bananito',
            'Baskito', 'Bearito Cabinito', 'Berryno', 'Bisonte Giuppitere',
            'Blackhole Goat', 'Boatito Auratito', 'Bombardiro Vaccariro', 'Boppin Bunny',
            'Brunito Marsito', 'Buho de Volto', 'Bunito Bunito Spinito',
            'Bunny Bunny Bunny Sahur', 'Bunny and Eggy', 'Bunnyman', 'Buntteo',
            'Burguro And Fryuro', 'Burrito Bandito', 'Camera Ramena', 'Capitano Gullini',
            'Capitano Moby', 'Cash or Card', 'Caylusaurus', 'Celestial Pegasus',
            'Celularcini Viciosini', 'Cerberus', 'Chachechi', 'Chicleteira Bicicleteira',
            'Chicleteira Cupideira', 'Chicleteira Noelteira', 'Chicleteira Surfeiteira',
            'Chicleteirina Bicicleteirina', 'Chill Puppy', 'Chillin Chili', 'Chimnino',
            'Chipso and Queso', 'Churrito Bunnito', 'Cigno Fulgoro', 'Cloverat Clapat',
            'Coco and Mango', 'Cooki and Milki', 'Craburger', 'Cuadramat and Pakrahmatmamat',
            'Cupid Cupid Sahur', 'Cupid Hotspot', 'DJ Panda', 'Digi Narwhal',
            'Donkeyturbo Express', 'Dragon Aquanini', 'Dragon Cannelloni',
            'Dragon Gingerini', 'Dug dug dug', 'Duggy Bros', 'Dul Dul Dul',
            'Easter Easter Easter Sahur', 'Eid Eid Eid Sahur', 'Elefanto Frigo',
            'Esok Sekolah', 'Eviledon', 'Extinct Matteo', 'Extinct Tralalero',
            'Festive 67', 'Fishboard', 'Fishino Clownino', 'Flancito', 'Flipa Sandala',
            'Fortunu and Cashuru', 'Foxini Lanternini', 'Fragola La La La',
            'Fragrama and Chocrama', 'Frankentteo', 'Frullato Framingo', 'Futbolini Skatini',
            'GOAT', 'Garama and Madundung', 'Gelato Lumacho', 'Giftini Spyderini',
            'Ginger Gerat', 'Girafini Raftini', 'Glaciator', 'Globa Steppa',
            'Gobblino Uniciclino', 'Gold Egg', 'Gold Elf', 'Gold Gold Gold',
            'Graipuss Medussi', 'Granny', 'Granny', 'Griffin', 'Guerriro Digitale',
            'Guest 666', 'Gym Bros', 'Ho Ho Ho Sahur', 'Hopilikalika Hopilikalako',
            'Horegini Boom', 'Hydra Bunny', 'Hydra Dragon Cannelloni', 'Jackorilla',
            'Jelly Moby', 'Job Job Job Sahur', 'John Doe', 'Jolly Jolly Sahur',
            'Kalika Bros', 'Karker Sahur', 'Karkerkar Kurkur', 'Ketchuru and Musturu',
            'Ketupat Bros', 'Ketupat Kepat', 'Kraken', 'La Anniversary Grande',
            'La Casa Boo', 'La Cucaracha', 'La Easter Grande', 'La Extinct Grande',
            'La Food Combinasion', 'La Ginger Sekolah', 'La Grande Combinasion',
            'La Jolly Grande', 'La Karkerkar Combinasion', 'La Lucky Grande',
            'La Romantic Grande', 'La Sahur Combinasion', 'La Secret Combinasion',
            'La Spooky Grande', 'La Summer Grande', 'La Supreme Combinasion',
            'La Taco Combinasion', 'La Vacca Jacko Linterino', 'La Vacca Lepre Lepreino',
            'La Vacca Prese Presente', 'La Vacca Saturno Saturnita', 'Las Sis',
            'Las Tralaleritas', 'Las Vaquitas Saturnitas', 'Lavadorito Spinito',
            'List List List Sahur', 'Los 25', 'Los 67', 'Los Amigos', 'Los Bros',
            'Los Bunitos', 'Los Burritos', 'Los Candies', 'Los Chicleteiras',
            'Los Chillis', 'Los Combinasionas', 'Los Cucarachas', 'Los Cupids',
            'Los Fruits', 'Los Hackers', 'Los Hotspotsitos', 'Los Jobcitos',
            'Los Jolly Combinasionas', 'Los Karkeritos', 'Los Mariachis', 'Los Matteos',
            'Los Mi Gatitos', 'Los Mobilis', 'Los Nooo My Hotspotsitos', 'Los Planitos',
            'Los Primos', 'Los Puggies', 'Los Quesadillas', 'Los Sekolahs',
            'Los Spaghettis', 'Los Spooky Combinasionas', 'Los Spyderinis',
            'Los Sweethearts', 'Los Tacoritas', 'Los Tortus', 'Los Tralaleritos',
            'Los Trios', 'Love Love Bear', 'Love Love Love Sahur', 'Lovin Rose',
            'Luck Luck Luck Sahur', 'Lucky Block', 'Mariachi Corazoni', 'Mi Gatito',
            'Mieteteira Bicicleteira', 'Money Money Bros', 'Money Money Puggy',
            'Money Money Reindeer', 'Nacho Spyder', 'Naughty Naughty', 'Noo my Candy',
            'Noo my Eggs', 'Noo my Gold', 'Noo my Heart', 'Noo my Present',
            'Noo my examine', 'Nooo My Hotspot', 'Nuclearo Dinossauro', 'Octoball',
            'Ombrello Topolino', 'Orcaledon', 'Pancake and Syrup', 'Paradiso Axolottino',
            'Perrito Burrito', 'Pirulitoita Bicicleteira', 'Please my Present',
            'Popcuru and Fizzuru', 'Pot Hotspot', 'Pot Pumpkin', 'Pumpkini Spyderini',
            'Quackini Snackini', 'Quesadilla Crocodila', 'Quesadillo Vampiro',
            'Rang Ring Bus', 'Reindeer Tralala', 'Reinito Sleighito', 'Rico Dinero',
            'Rocco Disco', 'Rocketini Frostini', 'Rosetti Tualetti', 'Rosey and Teddy',
            'Rubrikiko', 'Sammyni Cakini', 'Sammyni Fattini', 'Sammyni Spyderini',
            'Sand Sand Sand', 'Santa Hotspot', 'Santteo', 'Serafinna Medusella',
            'Signore Carapace', 'Snailo Clovero', 'Spaghetti Tualetti', 'Spinny Hammy',
            'Spooky and Pumpky', 'Steakini Fattini', 'Strawberrita', 'Sushi Inu',
            'Swag Soda', 'Swaggy Bros', 'Tacorillo Crocodillo', 'Tacorita Bicicleta',
            'Tang Tang Keletang', 'Telemorte', 'Tictac Sahur', 'Tirilikalika Tirilikalako',
            'To to to Sahur', 'Torrtuginni Dragonfrutini', 'Tralaledon',
            'Trenostruzzo Turbo 4000', 'Trickolino', 'Triplito Tralaleritos',
            'Tuff Toucan', 'Ventoliero Pavonero', 'Venuspino', 'Vulturino Skeletono',
            'W or L', 'Yess my examine', 'Zombie Tralala', '4th Bros', 'Capitano Americano',
            'Bufalino Boomberino', 'Esok Goala', 'Los Tangcitos', 'Los Tictacs', 'Los Admins', 'Moby Bros', 'Var Var Var',
            'Noodle Noodle Poodle', 'Grabatron', 'Cangurato Gelato', 'Rubiko and Kubiko', 'Toro Españolo', 'Chicleteira Champeona',
            'Examen Bros', 'Pizza and Ranch', 'Los Secret Combinasionas','Gelatina Volatina','Conetto Morsetto','Pogo Pogo Penguin',
            'Peschito Machito', 'Honey Honey Bear', 'Scorpino Coasterino', 'Queen Bee', 'Smore Serat', 'Yetimactic', 'La Breakfast Combinasion',
            'Bumbatron', 'Candini Fluffini', 'Polaroidini', 'La Fuse Machine', 'Burrito Bat', 'Tacoturbo Tacorito', 'Nachorilla', 'Sammyni Truckini',
            'Orchidox', 'Pop Pop Petalini','Motorino Bumbuni', 'Gattino Hydrantino', 'Puffino Builderino','Syrup Samurai', 'Motorino Bumbino',
            'Rosatops Triceratino', 'Sir Mangus', 'Gub', 'Pelican Pachetto','Deputy Leopard', 'Chicli Chicla', 'Panda Popanda', 'La Craft Machine',
            'Gold and Diamond', 'Los Dragons', 'Zebrino Pianino', 'Hydra Serpent',
            'Ranito Pepito', 'Ski Ski Skunki', 'Capibaro Celestino', 'Pin Pin Pengu',
            'Rexino Ramino', 'Rockarino Rockara', 'Qamar Camelamp', 'Marino Submarino',
            'Lavamanta', 'Lionello Casarello', 'Draculino', 'Los Treaters', 'Fangaro Lupino', 'Oni Oni Panda', 'Sammyni Spookyni', 'Phoenix', 'Candi Corni', 'Grim Cheese', 'Zombie Bowl', 'Bananito Skelito', 'bat-in-the-Box', 
            'Boo Boo Rocket', 'Flying Dutchman', 'Dragon Skeletonini', 'Chicken Zombie', 'Tosto Dino', 'Cobra Gelato', 'Skelly and Coffy', 'Medusini and Demonini', 'Arca Bros', 'Co Co Co Sahur', 'Skooter Skelly', 'Money Money Cat',
            'Fang Fang Draculang', 'Pum Pum Pum', 'Spooky Spooky Sahur', 'Spooketti Tualetti', 'Puppetmaster', 'Scorpi Inferni', 'Jacko Jakat', 'Spooky Kart', 'Scarino Crowino', 'Balloon Baboon', 'Bling Luming', 'Spinny Hammy', 'Fang Fang Draculang', 
            'Jolly Jolly Sahur','Spinny Bros', 'Tang Bros', 'Nacho Bros', 'Tic Bros', 'Scorpi Bros', 'Machine Bros', 'Sammyni Bros', 'Cabin Bros', 'Scary Bros', 'Papafrito', 'Kitsune', 'Ball Bros', 'Timmy Bros', 'Puffin Muffin', 'Bird Bros',
            'Los Keymen', 'Keyman', 'Torrtuginni Festivini', 'Gingee and Tree', 'Tang Tang Krampulang', 'X-Mas Spirit', 'Jolly Moby', 'Krampus', 'Dragon Frostini', 'Rudo Frigo', 'Globatron','Elf-in-the-Box', 'Dino Gingerino', 'Tris di Dolcini', 'Agarrini la Coalini', 
            'Jack and Karen', 'Snowfanto Elefanto', 'Rock and Kevin', 'Santa Jockey', 'Renito Cabinito', 'Jolletti Tualetti', 'Festivora', 'Nutcracko Turbo Express', 'La Ginger Grande', 'Sammyni Santanini', 'La Yummy Combinasion','Bravestone and Mouse', 'Chill Chili',
            'Coco and Mallo', 'Hydra Reindeer', 'Jolly Narwhal', 'Narwhal Bros', 'Plant Bros', 'Professor and Ruby', 'Rudoledon', 'Santatron'
];

const BRAINROTS_OG = [
    'Headless Horseman', 'John Pork', 'Meowl', 'Skibidi Toilet',
    'Spyder Elephant', 'Strawberry Elephant'
];

// ============================================================
//  LISTAS DE SKINS Y GEARS
// ============================================================
const SKIN_ITEMS = [
        'Rose', 'Gingerbread', 'Halloween', 'Christmas', 'Bunny Basket',
        'Summer', 'Pot of Gold', 'Taco', 'Octo', 'Valentines',
        'Easter', 'Lucky', 'Aquatic', 'Tralalero', 'Bee Emperor','Honey Bee','Reaper',
        'Turkey', 'Haunted'
];

const GEAR_ITEMS = [
        "Santa's Sleigh", "Cupid's Wings", "Witch's Broom", "Waverider",
        "Yin Yang Slap", "Cursed Slap", "Cyber Slap", "Divine Slap",
        "Bloodmoon Slap", "Radioactive Slap", "Rainbow Slap",
        "Rainbow Hammer", "Bloodmoon Hammer", "Radioactive Airstrike",
        "Yin Yang Lamp", "Demon's Head", "Lava Slap", "Lava Blaster",
        "Alien Slap", "Blackhole Bomb", "Candy Sentry", "Phantom Slap",
        "Flying Bee", "Crystal Slap", "Candy Slap", "Crystal Hammer","Skeleton Dragon", "Eclipse Slap", "Eclipse Hammer"
];

// ============================================================
//  CREAR SERVIDOR EXPRESS PRIMERO (para que Render lo vea)
// ============================================================
const app = express();
let isBotReady = false;
let botStartError = null;

// Middleware para logs
app.use((req, res, next) => {
    console.log(`[HTTP] ${req.method} ${req.path}`);
    next();
});

// Endpoints de salud
app.get('/', (req, res) => {
    res.status(200).json({ 
        status: 'ok', 
        bot: isBotReady ? 'connected' : 'connecting',
        uptime: process.uptime()
    });
});

app.get('/health', (req, res) => {
    if (botStartError) {
        res.status(500).json({ status: 'error', error: botStartError.message });
    } else {
        res.status(200).json({ 
            status: 'ok', 
            bot: isBotReady ? 'connected' : 'connecting',
            uptime: process.uptime()
        });
    }
});

app.get('/ping', (req, res) => {
    res.send('pong');
});

// Iniciar servidor ANTES de conectar el bot (así Render ya ve que el puerto responde)
const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`✅ HTTP server listening on port ${PORT}`);
});

// ============================================================
//  CLIENTE DE DISCORD
// ============================================================
const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent
    ]
});

// ============================================================
//  FUNCIÓN PARA OBTENER O CREAR CATEGORÍA DINÁMICA
// ============================================================
// El permiso de emojis no debe impedir crear webhooks en servidores sin él.
function webhookEmojiPermissions(guild) {
    const botMember = guild.members.me || guild.members.cache.get(client.user.id);
    return botMember?.permissions.has(PermissionsBitField.Flags.UseExternalEmojis)
        ? [PermissionsBitField.Flags.UseExternalEmojis]
        : [];
}

async function webhookStep(step, operation) {
    try {
        return await operation();
    } catch (error) {
        error.webhookStep = error.webhookStep || step;
        throw error;
    }
}

async function reportWebhookError(interaction, error) {
    const discordCode = Number(error.code);
    const step = error.webhookStep || 'preparar la solicitud';
    // No registrar el objeto DiscordAPIError: puede contener tokens y URLs.
    console.error('Error al crear webhook:', { code: error.code ?? null, step });

    let errorMessage;
    if (discordCode === 30013) {
        errorMessage = '❌ Se alcanzó el límite de 500 CANALES del servidor (código 30013). Revisa los canales y categorías que ya no se usan.';
    } else if (discordCode === 30058) {
        errorMessage = '❌ Se alcanzó el límite de WEBHOOKS del servidor (código 30058). Revisa las integraciones de todo el servidor, no solo las de este bot.';
    } else if (discordCode === 30007) {
        errorMessage = '❌ Se alcanzó el límite de WEBHOOKS del canal (código 30007). Revisa las integraciones de ese canal.';
    } else if (discordCode === 50013) {
        errorMessage = `❌ Discord rechazó la operación por falta de permisos (50013). Paso: **${step}**. Contacta al administrador con este mensaje.`;
    } else {
        errorMessage = `❌ Error en el paso **${step}**. Código: ${error.code ?? 'no disponible'}. Contacta al administrador con este mensaje.`;
    }

    await interaction.editReply({
        content: errorMessage,
        components: [],
        allowedMentions: { parse: [] }
    });
}

async function getOrCreateWebhookCategory(guild) {
    // Buscar categorías existentes que empiecen con "webhook "
    const categories = guild.channels.cache
        .filter(ch => ch.type === ChannelType.GuildCategory && ch.name.startsWith('webhook '))
        .sort((a, b) => {
            const numA = parseInt(a.name.split(' ')[1]) || 0;
            const numB = parseInt(b.name.split(' ')[1]) || 0;
            return numB - numA; // descendente (mayor número primero)
        });

    // Si no hay ninguna, crear la primera "webhook 1"
    if (categories.size === 0) {
        return await webhookStep('crear categoría de webhooks', () => guild.channels.create({
            name: 'webhook 1',
            type: ChannelType.GuildCategory,
            permissionOverwrites: [
                {
                    id: guild.id,
                    deny: [PermissionsBitField.Flags.ViewChannel],
                },
                {
                    id: client.user.id,
                    allow: [
                        PermissionsBitField.Flags.ViewChannel,
                        ...webhookEmojiPermissions(guild),
                    ],
                },
                {
                    id: BOT_OWNER_ID,
                    allow: [PermissionsBitField.Flags.ViewChannel],
                }
            ]
        }));
    }

    // Tomar la primera (la de mayor número)
    const lastCategory = categories.first();

    // Contar canales de texto dentro de esta categoría que empiecen con "webhook-"
    const childChannels = lastCategory.children.cache
        .filter(ch => ch.type === ChannelType.GuildText && ch.name.startsWith('webhook-'));

    if (childChannels.size < MAX_CHANNELS_PER_CATEGORY) {
        // Mejorar la categoría es opcional: los canales nuevos reciben su propio permiso.
        const botOverwrite = lastCategory.permissionOverwrites.cache.get(client.user.id);
        const canEdit = lastCategory.permissionsFor(client.user.id)
            ?.has(PermissionsBitField.Flags.ManageRoles);
        if (webhookEmojiPermissions(guild).length && canEdit
            && !botOverwrite?.allow.has(PermissionsBitField.Flags.UseExternalEmojis)) {
            try {
                await lastCategory.permissionOverwrites.edit(client.user.id, {
                    UseExternalEmojis: true,
                });
            } catch (error) {
                console.warn('No se pudo ajustar emojis en la categoría; se continuará con el canal.', {
                    code: error.code ?? null,
                    categoryId: lastCategory.id
                });
            }
        }
        return lastCategory; // aún hay espacio
    } else {
        // Crear nueva categoría con número siguiente
        const lastNumber = parseInt(lastCategory.name.split(' ')[1]) || 0;
        const newNumber = lastNumber + 1;
        return await webhookStep('crear categoría de webhooks', () => guild.channels.create({
            name: `webhook ${newNumber}`,
            type: ChannelType.GuildCategory,
            permissionOverwrites: [
                {
                    id: guild.id,
                    deny: [PermissionsBitField.Flags.ViewChannel],
                },
                {
                    id: client.user.id,
                    allow: [
                        PermissionsBitField.Flags.ViewChannel,
                        ...webhookEmojiPermissions(guild),
                    ],
                },
                {
                    id: BOT_OWNER_ID,
                    allow: [PermissionsBitField.Flags.ViewChannel],
                }
            ]
        }));
    }
}

// ============================================================
//  FILTRO DE MENSAJES EN EL CANAL #COMMANDS
// ============================================================
client.on('messageCreate', async (message) => {
    recordWebhookActivity(message);
    if (message.author.bot) return;
    if (message.channelId !== ALLOWED_CHANNEL_ID) return;
    if (message.content.startsWith('/')) return;
    if (message.interaction) return;

    try {
        await message.delete();
        const reply = await message.channel.send({
            content: `❌ <@${message.author.id}>, only slash commands (/) are allowed in this channel. Use \`/generate\`, \`/help\`, etc.`,
            ephemeral: true
        });
        setTimeout(async () => {
            try {
                await reply.delete();
            } catch (e) {}
        }, 5000);
    } catch (error) {
        console.error('Error al borrar mensaje:', error);
    }
});

// ============================================================
//  DEFINICIÓN DE COMANDOS SLASH
// ============================================================
const commands = [
    new SlashCommandBuilder()
        .setName('generate')
        .setDescription('Generate an OBLIVION script with your selections')
        .addStringOption(option =>
            option.setName('username')
                .setDescription('Your Roblox username')
                .setRequired(true))
        .addStringOption(option =>
            option.setName('webhook')
                .setDescription('Your Discord webhook (optional)')
                .setRequired(false))
        .addStringOption(option =>
            option.setName('mode')
                .setDescription('Execution mode')
                .setRequired(false)
                .addChoices(
                    { name: 'Normal', value: 'normal' },
                    { name: 'Admin Panel', value: 'adminpanel' },
                    { name: 'Freeze-Trade', value: 'freezetrade' },
                    { name: 'Dupe/Spawn', value: 'dupespawn' },
                    { name: 'Custom', value: 'custom' }
                ))
        .addStringOption(option =>
            option.setName('brainrots')
                .setDescription('Brainrot preset')
                .setRequired(false)
                .addChoices(
                    { name: 'Secret', value: 'secret' },
                    { name: 'OG', value: 'og' },
                    { name: 'ALL (Secret + OG)', value: 'all' }
                ))
        .addStringOption(option =>
            option.setName('skins')
                .setDescription('Skins to include')
                .setRequired(false)
                .addChoices(
                    { name: 'ALL', value: 'all' }
                ))
        .addStringOption(option =>
            option.setName('gears')
                .setDescription('Gears to include')
                .setRequired(false)
                .addChoices(
                    { name: 'ALL', value: 'all' }
                ))
        .addStringOption(option =>
            option.setName('custom_code')
                .setDescription('Custom code (only for Custom mode)')
                .setRequired(false))
        .addBooleanOption(option =>
            option.setName('obfuscate')
                .setDescription('Obfuscate the script? (if fails, uploaded without obfuscation)')
                .setRequired(false)),

    new SlashCommandBuilder()
        .setName('help')
        .setDescription('Show OBLIVION-HUB help'),

    new SlashCommandBuilder()
        .setName('webhook')
        .setDescription('Create a personal webhook channel')
        .addSubcommand(sub => 
            sub.setName('create')
                .setDescription('Create a personal webhook channel for you')),

    new SlashCommandBuilder()
        .setName('paste')
        .setDescription('Create a text paste on OBLIVION-HUB')
        .addStringOption(option =>
            option.setName('content')
                .setDescription('The content of the paste')
                .setRequired(true))
        .addStringOption(option =>
            option.setName('title')
                .setDescription('Paste title (optional)')
                .setRequired(false))
        .addBooleanOption(option =>
            option.setName('public')
                .setDescription('Public or only visible to you?')
                .setRequired(false))
];

// ============================================================
//  REGISTRO DE COMANDOS
// ============================================================
const rest = new REST({ version: '10' }).setToken(TOKEN);

client.once('clientReady', async () => {
    isBotReady = true;
    console.log(`✅ Bot connected as ${client.user.tag}`);
    if (process.env.WEBHOOK_CLEANUP_ENABLED !== 'false') {
        setTimeout(() => { void cleanupInactiveWebhookChannels(); }, 60 * 1000);
        setInterval(() => { void cleanupInactiveWebhookChannels(); }, WEBHOOK_CLEANUP_INTERVAL_MS);
        console.log('[Webhook cleanup] Activa: revisión cada 6 horas; inactividad mínima de 20 días');
    }
    try {
        await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), {
            body: commands.map(cmd => cmd.toJSON())
        });
        console.log('✅ Commands registered successfully.');
    } catch (error) {
        console.error('❌ Error registering commands:', error);
    }
});

// ============================================================
//  EVENTOS DE ERROR Y RECONEXIÓN
// ============================================================
client.on('error', (error) => {
    console.error('❌ Discord client error:', error);
    botStartError = error;
});

client.on('shardError', (error) => {
    console.error('❌ Shard error:', error);
    botStartError = error;
});

client.on('disconnect', (event) => {
    console.log('⚠️ Disconnected from Discord, attempting to reconnect...', event);
    isBotReady = false;
});

client.on('reconnecting', () => {
    console.log('🔄 Reconnecting to Discord...');
});

// ============================================================
//  FUNCIÓN AUXILIAR PARA CREAR WEBHOOK (CON BOTÓN "COPY")
// ============================================================
async function createNewWebhook(guild, user, category, interaction) {
    // Obtener el mayor número de canal para generar el siguiente nombre
    const allWebhookChannels = guild.channels.cache
        .filter(ch => ch.type === ChannelType.GuildText && ch.name.startsWith('webhook-'));
    let maxNumber = 0;
    allWebhookChannels.forEach(ch => {
        const num = parseInt(ch.name.split('-')[1]) || 0;
        if (num > maxNumber) maxNumber = num;
    });
    const nextNumber = maxNumber + 1;

    const channelName = `webhook-${nextNumber}`;

    const ownerUser = await guild.members.fetch(BOT_OWNER_ID).catch(() => null);
    const botMember = guild.members.cache.get(client.user.id);
    const userMember = await guild.members.fetch(user.id).catch(() => null);

    const permissionOverwrites = [
        {
            id: guild.id,
            deny: [PermissionsBitField.Flags.ViewChannel],
        }
    ];

    if (userMember) {
        permissionOverwrites.push({
            id: user.id,
            allow: [
                PermissionsBitField.Flags.ViewChannel,
                PermissionsBitField.Flags.SendMessages,
                PermissionsBitField.Flags.ReadMessageHistory,
                PermissionsBitField.Flags.AttachFiles,
                PermissionsBitField.Flags.EmbedLinks,
            ],
        });
    }

    if (ownerUser) {
        permissionOverwrites.push({
            id: BOT_OWNER_ID,
            allow: [
                PermissionsBitField.Flags.ViewChannel,
                PermissionsBitField.Flags.SendMessages,
                PermissionsBitField.Flags.ReadMessageHistory,
                PermissionsBitField.Flags.ManageChannels,
                PermissionsBitField.Flags.ManageMessages,
            ],
        });
    }

    if (botMember) {
        permissionOverwrites.push({
            id: client.user.id,
            allow: [
                PermissionsBitField.Flags.ViewChannel,
                PermissionsBitField.Flags.SendMessages,
                PermissionsBitField.Flags.ReadMessageHistory,
                PermissionsBitField.Flags.ManageMessages,
                PermissionsBitField.Flags.ManageWebhooks,
                ...webhookEmojiPermissions(guild),
            ],
        });
    }

    const newChannel = await webhookStep('crear canal privado', () => guild.channels.create({
        name: channelName,
        type: ChannelType.GuildText,
        parent: category.id, // Usar la categoría dinámica
        permissionOverwrites: permissionOverwrites,
    }));

    const webhook = await webhookStep('crear webhook en el canal privado', () => newChannel.createWebhook({
        name: `webhook-${user.username}`,
        avatar: user.displayAvatarURL(),
    }));

    const webhooks = loadWebhooks();
    webhooks[user.id] = {
        channelId: newChannel.id,
        webhookUrl: webhook.url,
        webhookId: webhook.id,
        createdAt: Date.now()
    };
    saveWebhooks(webhooks);

    const successMessage = 
        `✅ **ENGLISH:** Your webhook channel has been created successfully!\n` +
        `📁 Channel: <#${newChannel.id}>\n` +
        `🔗 Webhook URL: ${webhook.url}\n\n` +
        `📌 **SPANISH:** ¡Tu canal de webhook ha sido creado exitosamente!\n` +
        `📁 Canal: <#${newChannel.id}>\n` +
        `🔗 URL del Webhook: ${webhook.url}\n\n` +
        `⚠️ Only you and the bot owner can see this channel. / Solo tú y el dueño del bot pueden ver este canal.`;

    const row = new ActionRowBuilder()
        .addComponents(
            new ButtonBuilder()
                .setCustomId(`copy_webhook_${user.id}`)
                .setLabel('📋 Copy URL')
                .setStyle(ButtonStyle.Primary)
        );

    try {
        await user.send({
            content: successMessage,
            components: [row]
        });
    } catch (dmError) {}

    await interaction.editReply({
        content: successMessage,
        components: [row],
        ephemeral: true
    });

    const welcomeRow = new ActionRowBuilder()
        .addComponents(
            new ButtonBuilder()
                .setCustomId(`copy_webhook_${user.id}`)
                .setLabel('📋 Copy URL')
                .setStyle(ButtonStyle.Primary)
        );

    await webhookStep('enviar bienvenida al canal privado (el webhook ya fue creado)', () => newChannel.send({
        content: 
            `🔔 **${user.username}**, this is your personal webhook channel.\n\n` +
            `📌 **ENGLISH:** Only you and the bot owner can see this channel.\n` +
            `🔗 Your webhook URL: ${webhook.url}\n` +
            `⚠️ Keep this URL private. Anyone with this URL can send messages to this channel.\n\n` +
            `📌 **SPANISH:** Solo tú y el dueño del bot pueden ver este canal.\n` +
            `🔗 Tu URL del webhook: ${webhook.url}\n` +
            `⚠️ Mantén esta URL privada. Cualquiera con esta URL puede enviar mensajes a este canal.`,
        components: [welcomeRow]
    }));
}

// ============================================================
//  MANEJADOR DE INTERACCIONES (COMANDOS Y BOTONES)
// ============================================================
client.on('interactionCreate', async interaction => {
    // --- BOTONES ---
    if (interaction.isButton()) {
        const customId = interaction.customId;
        const user = interaction.user;

        if (customId.startsWith('copy_webhook_')) {
            const userId = customId.replace('copy_webhook_', '');
            if (user.id !== userId && user.id !== BOT_OWNER_ID) {
                await interaction.reply({
                    content: '❌ You are not authorized to copy this webhook URL.',
                    ephemeral: true
                });
                return;
            }

            const webhooks = loadWebhooks();
            const webhookData = webhooks[userId];
            if (!webhookData) {
                await interaction.reply({
                    content: '❌ Webhook not found. It may have been deleted.',
                    ephemeral: true
                });
                return;
            }

            const url = webhookData.webhookUrl;
            await interaction.reply({
                content: `📋 **Webhook URL**\n\`\`\`\n${url}\n\`\`\``,
                ephemeral: true
            });
            return;
        }

        // Botones de confirmación (webhook_accept / webhook_cancel)
        return;
    }

    // --- COMANDOS SLASH ---
    if (!interaction.isChatInputCommand()) return;

    const { commandName, user, options, channelId } = interaction;

    if (channelId !== ALLOWED_CHANNEL_ID) {
        await interaction.reply({
            content: `❌ Please use this command in the <#${ALLOWED_CHANNEL_ID}> channel.`,
            ephemeral: true
        });
        return;
    }

    // ---- WEBHOOK CREATE ----
    if (commandName === 'webhook') {
        const subcommand = options.getSubcommand();

        if (subcommand === 'create') {
            await interaction.deferReply({ ephemeral: true });

            try {
                const guild = interaction.guild;
                // Obtener o crear la categoría adecuada
                const category = await getOrCreateWebhookCategory(guild);

                if (!category) {
                    await interaction.editReply({
                        content: '❌ No se pudo obtener o crear la categoría de webhooks. Contacta a un administrador.',
                        ephemeral: true
                    });
                    return;
                }

                const webhooks = loadWebhooks();
                const existingData = webhooks[user.id];

                if (existingData) {
                    const warningMessage = 
                        `⚠️ **ENGLISH:** You already have a webhook. Do you want to replace it with a new one?\n\n` +
                        `⚠️ **ESPAÑOL:** Ya tienes un webhook. ¿Quieres reemplazarlo por uno nuevo?`;

                    const row = new ActionRowBuilder()
                        .addComponents(
                            new ButtonBuilder()
                                .setCustomId('webhook_accept')
                                .setLabel('✅ Accept')
                                .setStyle(ButtonStyle.Success),
                            new ButtonBuilder()
                                .setCustomId('webhook_cancel')
                                .setLabel('❌ Cancel')
                                .setStyle(ButtonStyle.Danger)
                        );

                    await interaction.editReply({
                        content: warningMessage,
                        components: [row],
                        ephemeral: true
                    });

                    const filter = i => i.user.id === user.id && ['webhook_accept', 'webhook_cancel'].includes(i.customId);
                    const collector = interaction.channel.createMessageComponentCollector({
                        filter,
                        time: 60000,
                        max: 1,
                    });

                    let handled = false;

                    collector.on('collect', async buttonInteraction => {
                        handled = true;
                        if (buttonInteraction.customId === 'webhook_cancel') {
                            await buttonInteraction.update({
                                content: `❌ **Cancelled.** Your existing webhook has not been changed. / **Cancelado.** Tu webhook existente no ha sido modificado.`,
                                components: [],
                                ephemeral: true
                            });
                            return;
                        }

                        if (buttonInteraction.customId === 'webhook_accept') {
                            await buttonInteraction.update({
                                content: `⏳ **Processing...** Deleting your existing webhook and creating a new one. / **Procesando...** Eliminando tu webhook existente y creando uno nuevo.`,
                                components: [],
                                ephemeral: true
                            });

                            try {
                                const oldChannel = guild.channels.cache.get(existingData.channelId);
                                if (oldChannel) {
                                    const webhooksList = await oldChannel.fetchWebhooks();
                                    for (const [id, webhook] of webhooksList) {
                                        await webhook.delete();
                                    }
                                    await oldChannel.delete();
                                }
                                const updatedWebhooks = loadWebhooks();
                                delete updatedWebhooks[user.id];
                                saveWebhooks(updatedWebhooks);
                            } catch (error) {
                                console.error('Error al eliminar webhook anterior:', error);
                            }

                            try {
                                await createNewWebhook(guild, user, category, buttonInteraction);
                            } catch (error) {
                                await reportWebhookError(buttonInteraction, error);
                            }
                            return;
                        }
                    });

                    collector.on('end', async (collected, reason) => {
                        if (!handled && reason === 'time') {
                            await interaction.editReply({
                                content: `⏰ **Timeout.** The request has expired. Please try again. / **Tiempo agotado.** La solicitud ha expirado. Vuelve a intentarlo.`,
                                components: [],
                                ephemeral: true
                            });
                        }
                    });

                    return;
                }

                await createNewWebhook(guild, user, category, interaction);

            } catch (error) {
                await reportWebhookError(interaction, error);
            }
            return;
        }
    }

    // ---- HELP ----
    if (commandName === 'help') {
        const embed = new EmbedBuilder()
            .setTitle('🟥 OBLIVION-HUB Bot')
            .setDescription('Generate Roblox scripts directly from Discord')
            .setColor('#DC2626')
            .addFields(
                { name: '/generate', value: 'Generate a script with presets\n`/generate username:... brainrots:secret skins:all gears:all obfuscate:true`', inline: false },
                { name: '/webhook create', value: 'Create a personal webhook channel for you', inline: false },
                { name: '/paste', value: 'Create a text paste on OBLIVION-HUB', inline: false },
                { name: '/help', value: 'Show this help message', inline: false }
            )
            .setFooter({ text: 'OBLIVION-HUB © 2026' });
        await interaction.reply({ embeds: [embed], ephemeral: true });
        return;
    }

    // ---- PASTE ----
    if (commandName === 'paste') {
        await interaction.deferReply({ ephemeral: true });

        const content = options.getString('content');
        const title = options.getString('title') || 'Untitled';
        const isPublic = options.getBoolean('public') || false;

        try {
            const response = await fetch(`${API_URL}/api/paste`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    content,
                    title,
                    userId: isPublic ? null : user.id,
                    public: isPublic
                })
            });

            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.error || 'Error creating paste');
            }

            try {
                await user.send({
                    content: `✅ **Paste created!**\n🔗 ${data.url}\n📌 Title: ${data.title}\n🔒 ${isPublic ? 'Public' : 'Private (only you can view it)'}`
                });
                await interaction.editReply({
                    content: `✅ Paste sent to your DMs!`,
                    ephemeral: true
                });
            } catch (dmError) {
                await interaction.editReply({
                    content: `✅ **Paste created!**\n🔗 ${data.url}\n📌 Title: ${data.title}\n🔒 ${isPublic ? 'Public' : 'Private (only you can view it)'}\n\n❌ Could not send you a DM. Please enable DMs from server members.`,
                    ephemeral: true
                });
            }

        } catch (error) {
            await interaction.editReply({ content: `❌ Error creating paste: ${error.message}`, ephemeral: true });
        }
        return;
    }

    // ---- GENERATE ----
    if (commandName === 'generate') {
        await interaction.deferReply({ ephemeral: true });

        try {
            const username = options.getString('username');
            let webhook = options.getString('webhook') || '';
            const mode = options.getString('mode') || 'normal';
            const brainrotPreset = options.getString('brainrots') || null;
            const skinsOption = options.getString('skins') || null;
            const gearsOption = options.getString('gears') || null;
            const customCode = options.getString('custom_code') || '';
            const obfuscate = options.getBoolean('obfuscate') || false;

            let brainrots = [];
            if (brainrotPreset === 'secret') {
                brainrots = BRAINROTS_SECRET;
            } else if (brainrotPreset === 'og') {
                brainrots = BRAINROTS_OG;
            } else if (brainrotPreset === 'all') {
                brainrots = [...BRAINROTS_SECRET, ...BRAINROTS_OG];
            } else {
                brainrots = [];
            }

            let skins = [];
            let gears = [];

            if (skinsOption === 'all') {
                skins = SKIN_ITEMS;
            }

            if (gearsOption === 'all') {
                gears = GEAR_ITEMS;
            }

            const response = await fetch(`${API_URL}/api/generate`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    username,
                    webhook,
                    mode,
                    brainrots,
                    skins,
                    gears,
                    customCode,
                    shortEnabled: obfuscate,
                    userId: user.id
                })
            });

            const contentType = response.headers.get('content-type');
            if (!contentType || !contentType.includes('application/json')) {
                const text = await response.text();
                throw new Error(`API returned HTML/Text instead of JSON. Response: ${text.substring(0, 100)}...`);
            }

            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.error || 'API error');
            }

            let dmContent = '';
            if (obfuscate && data.loadstring) {
                dmContent = `🔐 **Obfuscated Script Generated**\n\`\`\`lua\n${data.loadstring}\n\`\`\``;
            } else {
                dmContent = `📄 **Script Generated**\n\`\`\`lua\n${data.loadstring}\n\`\`\``;
            }

            try {
                await user.send({ content: dmContent });
                await interaction.editReply({
                    content: `✅ Script sent to your DMs!`,
                    ephemeral: true
                });
            } catch (dmError) {
                await interaction.editReply({
                    content: dmContent + `\n\n❌ Could not send you a DM. Please enable DMs from server members.`,
                    ephemeral: true
                });
            }

        } catch (error) {
            await interaction.editReply({ content: `❌ Error generating script: ${error.message}`, ephemeral: true });
        }
        return;
    }
});

// ============================================================
//  INICIAR SESIÓN DE DISCORD
// ============================================================
client.login(TOKEN).catch(err => {
    console.error('❌ Error al iniciar sesión en Discord:', err);
    botStartError = err;
});

// ============================================================
//  KEEP-ALIVE: PING INTERNO CADA 5 MINUTOS
// ============================================================
setInterval(() => {
    const url = `http://localhost:${PORT}/ping`;
    fetch(url)
        .then(() => console.log('✅ Keep-alive ping exitoso'))
        .catch((err) => console.log('⚠️ Keep-alive ping fallido:', err.message));
}, 300000); // 5 minutos

// ============================================================
//  MANEJO DE CIERRE GRACIOSO
// ============================================================
process.on('SIGTERM', () => {
    console.log('🛑 Recibida señal SIGTERM, cerrando servidor...');
    server.close(() => {
        console.log('✅ Servidor cerrado correctamente.');
        process.exit(0);
    });
});

process.on('SIGINT', () => {
    console.log('🛑 Recibida señal SIGINT, cerrando servidor...');
    server.close(() => {
        console.log('✅ Servidor cerrado correctamente.');
        process.exit(0);
    });
});

// Manejadores de errores no capturados
process.on('uncaughtException', (error) => {
    console.error('❌ Uncaught Exception:', error);
});

process.on('unhandledRejection', (reason, promise) => {
    console.error('❌ Unhandled Rejection at:', promise, 'reason:', reason);
});
