const { getProductStockCounts, getSetting } = require('./database');
const { EmbedBuilder } = require('discord.js');

async function updateStockMessage(client) {
  let channelId = getSetting('stock_channel_id') || process.env.LIVE_STOCK_CHANNEL_ID;
  if (!channelId) return;

  const channel = client.channels.cache.get(channelId);
  if (!channel) return;

  const stocks = getProductStockCounts();
  if (stocks.length === 0) return;

  const embed = new EmbedBuilder()
    .setTitle('📊 Live Stock')
    .setColor(0x00ff00)
    .setTimestamp();

  for (const item of stocks) {
    embed.addFields({
      name: item.product_name,
      value: `🟢 ${item.available} available / ${item.total} total`,
      inline: true
    });
  }

  const messages = await channel.messages.fetch({ limit: 5 });
  const botMsg = messages.find(m => m.author.id === client.user.id);
  if (botMsg) {
    await botMsg.edit({ embeds: [embed] });
  } else {
    await channel.send({ embeds: [embed] });
  }
}

function startStockUpdater(client) {
  updateStockMessage(client);
  setInterval(() => updateStockMessage(client), 10 * 60 * 1000);
}

module.exports = { startStockUpdater, updateStockMessage };
