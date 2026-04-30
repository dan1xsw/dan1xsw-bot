const { getAvailableAccount, markAccountUsed, markAccountAvailable, createOrder } = require('./database');

function deliverAccount(productName, orderId, discordUserId, warrantyDays) {
  const account = getAvailableAccount(productName);
  if (!account) return null;
  markAccountUsed(account.id);
  createOrder(orderId, productName, discordUserId, account.id, warrantyDays);
  return account.account_data;
}

function replaceAccount(orderId) {
  const order = require('./database').getOrderByOrderId(orderId);
  if (!order) return { success: false, message: 'Order not found.' };
  if (new Date(order.warranty_expires) < new Date()) return { success: false, message: 'Warranty has expired.' };
  const newAccount = getAvailableAccount(order.product_name);
  if (!newAccount) return { success: false, message: 'No replacement accounts in stock.' };
  markAccountUsed(newAccount.id);
  const db = require('./database').db;
  db.prepare('UPDATE orders SET account_id = ?, replaced = replaced + 1, warranty_expires = ? WHERE order_id = ?').run(newAccount.id, new Date(Date.now() + 30*24*60*60*1000).toISOString(), orderId);
  return { success: true, account_data: newAccount.account_data };
}

module.exports = { deliverAccount, replaceAccount };
