const express = require('express');
const crypto = require('crypto');
const { deliverAccount } = require('./inventory');
const { updateStockMessage } = require('./stockMessage');

module.exports = (client) => {
  const router = express.Router();
  router.post('/deliver', (req, res) => {
    const signature = req.headers['x-signature'];
    const secret = process.env.SELLAUTH_WEBHOOK_SECRET;
    const body = JSON.stringify(req.body);
    const hash = crypto.createHmac('sha256', secret).update(body).digest('hex');
    if (signature !== hash) return res.status(401).json({ error: 'Invalid signature' });
    const { order_id, product_name, discord_id } = req.body;
    if (!order_id || !product_name) return res.status(400).json({ error: 'Missing order_id/product_name' });
    const warrantyDays = parseInt(process.env.WARRANTY_DAYS) || 30;
    const accountData = deliverAccount(product_name, order_id, discord_id, warrantyDays);
    if (!accountData) return res.status(200).send('OUT_OF_STOCK');
    if (discord_id) {
      const guild = client.guilds.cache.get(process.env.GUILD_ID);
      if (guild) guild.members.fetch(discord_id).then(m => m.roles.add(process.env.BUYER_ROLE_ID).catch(() => {})).catch(() => {});
    }
    updateStockMessage(client);
    return res.status(200).send(accountData);
  });
  router.get('/health', (req, res) => res.send('OK'));
  return router;
};
