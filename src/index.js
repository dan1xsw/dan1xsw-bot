require('dotenv').config();
const express = require('express');
const bot = require('./bot');
const apiRoutes = require('./api')(bot);
const { startStockUpdater } = require('./stockMessage');

const app = express();
app.use(express.json());
app.use('/webhook', apiRoutes);

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`API running on port ${PORT}`));

bot.login(process.env.DISCORD_TOKEN);
bot.once('ready', () => startStockUpdater(bot));
