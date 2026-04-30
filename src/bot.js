const { Client, GatewayIntentBits, Partials, SlashCommandBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, ChannelType, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { getOrderByOrderId, getOrderByDiscordId, addVouch, db, getSetting, setSetting } = require('./database');
const { replaceAccount } = require('./inventory');
const { updateStockMessage } = require('./stockMessage');

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers
  ],
  partials: [Partials.Channel]
});

client.once('ready', async () => {
  console.log(`Bot logged in as ${client.user.tag}`);

  const commands = [
    new SlashCommandBuilder().setName('ticket').setDescription('Open a support ticket')
      .addStringOption(opt => opt.setName('issue').setDescription('Brief description').setRequired(true)),
    new SlashCommandBuilder().setName('vouch').setDescription('Leave a review')
      .addIntegerOption(opt => opt.setName('rating').setDescription('1-5 stars').setRequired(true).setMinValue(1).setMaxValue(5))
      .addStringOption(opt => opt.setName('comment').setDescription('Your experience').setRequired(true)),
    new SlashCommandBuilder().setName('stock').setDescription('Refresh stock embed (admin only)'),
    new SlashCommandBuilder().setName('addstock').setDescription('Add accounts (Admin only)')
      .addStringOption(opt => opt.setName('product').setDescription('Product name').setRequired(true))
      .addStringOption(opt => opt.setName('accounts').setDescription('email:pass per line').setRequired(true)),
    new SlashCommandBuilder().setName('setup').setDescription('🛠️ Automatically create the entire server layout (Admin only)')
  ];

  for (const guild of client.guilds.cache) {
    await guild[1].commands.set(commands);
  }
  console.log('Slash commands registered.');
});

// ------- /setup command -------
client.on('interactionCreate', async interaction => {
  if (!interaction.isChatInputCommand()) return;

  if (interaction.commandName === 'setup') {
    if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
      return interaction.reply({ content: '❌ Only server admins can use this.', ephemeral: true });
    }
    await interaction.deferReply({ ephemeral: true });
    const guild = interaction.guild;

    try {
      // Roles
      const buyerRole = await guild.roles.create({ name: 'Buyer', color: 'Green' });
      const vipRole = await guild.roles.create({ name: 'VIP', color: 'Gold' });
      const staffRole = await guild.roles.create({ name: 'Staff', color: 'Blue' });

      // Categories
      const welcomeCat = await guild.channels.create({ name: '📌 WELCOME & INFO', type: ChannelType.GuildCategory });
      const stockCat = await guild.channels.create({ name: '💸 STOCK & PROOF', type: ChannelType.GuildCategory });
      const supportCat = await guild.channels.create({ name: '🛠️ SUPPORT AREA', type: ChannelType.GuildCategory });
      const premiumCat = await guild.channels.create({ name: '🔑 PREMIUM LOUNGE', type: ChannelType.GuildCategory });

      const everyoneDeny = { id: guild.id, deny: ['ViewChannel'] };
      const everyoneAllow = { id: guild.id, allow: ['ViewChannel'] };
      const buyerAllow = { id: buyerRole.id, allow: ['ViewChannel'] };
      const staffAllow = { id: staffRole.id, allow: ['ViewChannel'] };

      // Create channels
      const welcomeCh = await guild.channels.create({ name: '👋・welcome', type: ChannelType.GuildText, parent: welcomeCat.id, permissionOverwrites: [everyoneAllow] });
      const getAccessCh = await guild.channels.create({ name: '🔒・get-access', type: ChannelType.GuildText, parent: welcomeCat.id, permissionOverwrites: [everyoneAllow] });
      const annCh = await guild.channels.create({ name: '📢・announcements', type: ChannelType.GuildText, parent: welcomeCat.id, permissionOverwrites: [ { id: guild.id, deny: ['SendMessages'] }, staffAllow ] });
      const liveStockCh = await guild.channels.create({ name: '📊・live-stock', type: ChannelType.GuildText, parent: stockCat.id, permissionOverwrites: [everyoneAllow] });
      const vouchCh = await guild.channels.create({ name: '⭐・vouches', type: ChannelType.GuildText, parent: stockCat.id, permissionOverwrites: [everyoneAllow] });
      const proofCh = await guild.channels.create({ name: '📸・service-proof', type: ChannelType.GuildText, parent: stockCat.id, permissionOverwrites: [staffAllow] });
      const ticketCh = await guild.channels.create({ name: '🎫・create-ticket', type: ChannelType.GuildText, parent: supportCat.id, permissionOverwrites: [everyoneAllow] });
      const faqCh = await guild.channels.create({ name: '❓・faq', type: ChannelType.GuildText, parent: supportCat.id, permissionOverwrites: [everyoneAllow, { id: guild.id, deny: ['SendMessages'] }] });
      const premChat = await guild.channels.create({ name: '💎・premium-chat', type: ChannelType.GuildText, parent: premiumCat.id, permissionOverwrites: [everyoneDeny, buyerAllow, staffAllow] });
      const giveawaysCh = await guild.channels.create({ name: '🎁・giveaways', type: ChannelType.GuildText, parent: premiumCat.id, permissionOverwrites: [everyoneDeny, buyerAllow, staffAllow] });
      const outageCh = await guild.channels.create({ name: '🔔・outage-alerts', type: ChannelType.GuildText, parent: premiumCat.id, permissionOverwrites: [everyoneDeny, buyerAllow, staffAllow] });

      // Save IDs
      setSetting('buyer_role_id', buyerRole.id);
      setSetting('vip_role_id', vipRole.id);
      setSetting('staff_role_id', staffRole.id);
      setSetting('stock_channel_id', liveStockCh.id);
      setSetting('vouch_channel_id', vouchCh.id);
      setSetting('ticket_category_id', supportCat.id);
      setSetting('guild_id', guild.id);

      await welcomeCh.send({ embeds: [new EmbedBuilder().setTitle('🏆 Welcome to DAN1XSW PREMIUM STORE').setDescription('Your #1 source for premium accounts.\n\nCheck #📊・live-stock for stock, #🎫・create-ticket for support.').setColor(0x00ff00)] });
      await interaction.editReply({ content: '✅ Setup complete! All channels, roles, and permissions created.', ephemeral: true });
      setTimeout(() => updateStockMessage(client), 2000);
    } catch (e) {
      console.error(e);
      await interaction.editReply({ content: '❌ Setup failed. Check logs.', ephemeral: true });
    }
  }

  // ------- /ticket command (modal) -------
  if (interaction.commandName === 'ticket') {
    const modal = new ModalBuilder().setCustomId('ticket_modal').setTitle('Support Ticket')
      .addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('order_id').setLabel('Your SellAuth Order ID').setStyle(TextInputStyle.Short).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('details').setLabel('Detailed description').setStyle(TextInputStyle.Paragraph).setValue(interaction.options.getString('issue')).setRequired(true))
      );
    await interaction.showModal(modal);
  }

  // ------- /vouch -------
  if (interaction.commandName === 'vouch') {
    const rating = interaction.options.getInteger('rating');
    const comment = interaction.options.getString('comment');
    addVouch(interaction.user.id, interaction.user.username, rating, comment);
    const vouchChannelId = getSetting('vouch_channel_id') || process.env.VOUCH_CHANNEL_ID;
    const vouchChannel = client.channels.cache.get(vouchChannelId);
    if (vouchChannel) {
      const embed = new EmbedBuilder().setAuthor({ name: interaction.user.username, iconURL: interaction.user.displayAvatarURL() }).setTitle(`${rating}⭐ Review`).setDescription(comment).setColor(0x00ff00).setTimestamp();
      await vouchChannel.send({ embeds: [embed] });
      await interaction.reply({ content: '✅ Review posted!', ephemeral: true });
    } else {
      await interaction.reply({ content: 'Review saved, but vouch channel not set up.', ephemeral: true });
    }
  }

  // ------- /stock (admin) -------
  if (interaction.commandName === 'stock') {
    if (!interaction.member.permissions.has('Administrator')) return interaction.reply({ content: '❌ Only admins.', ephemeral: true });
    await updateStockMessage(client);
    await interaction.reply({ content: 'Stock embed updated!', ephemeral: true });
  }

  // ------- /addstock (admin) -------
  if (interaction.commandName === 'addstock') {
    if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) return interaction.reply({ content: '❌ Admin only.', ephemeral: true });
    const product = interaction.options.getString('product');
    const raw = interaction.options.getString('accounts');
    const accounts = raw.split('\n').map(l => l.trim()).filter(l => l.length > 0);
    if (accounts.length === 0) return interaction.reply({ content: '❌ No accounts.', ephemeral: true });
    const insert = db.prepare('INSERT INTO inventory (product_name, account_data) VALUES (?, ?)');
    const insertMany = db.transaction(accs => { for (const a of accs) insert.run(product, a); });
    try {
      insertMany(accounts);
      await updateStockMessage(client);
      await interaction.reply({ content: `✅ Added ${accounts.length} accounts to **${product}**.`, ephemeral: true });
    } catch (err) { console.error(err); await interaction.reply({ content: '❌ Error.', ephemeral: true }); }
  }
});

// ------- Modal submit (ticket logic) -------
client.on('interactionCreate', async interaction => {
  if (!interaction.isModalSubmit() || interaction.customId !== 'ticket_modal') return;
  const orderId = interaction.fields.getTextInputValue('order_id');
  const details = interaction.fields.getTextInputValue('details');
  const order = getOrderByOrderId(orderId);
  if (!order) return interaction.reply({ content: '❌ Order not found.', ephemeral: true });

  const guild = interaction.guild;
  const member = interaction.member;
  const catId = getSetting('ticket_category_id');
  const parent = catId ? guild.channels.cache.get(catId) : null;

  try {
    let ticketChannel;
    if (parent && parent.type === ChannelType.GuildText) {
      const msg = await parent.send(`🎫 Ticket for ${member}`);
      ticketChannel = await msg.startThread({ name: `ticket-${member.user.username}`, autoArchiveDuration: 1440 });
      await msg.delete();
    } else {
      ticketChannel = await guild.channels.create({
        name: `ticket-${member.user.username}`,
        type: ChannelType.GuildText,
        parent: catId || null,
        permissionOverwrites: [
          { id: guild.id, deny: ['ViewChannel'] },
          { id: member.id, allow: ['ViewChannel', 'SendMessages'] },
          { id: client.user.id, allow: ['ViewChannel', 'SendMessages'] }
        ]
      });
    }

    const embed = new EmbedBuilder().setTitle('Support Ticket').addFields({ name: 'Order ID', value: orderId }, { name: 'Product', value: order.product_name }, { name: 'Issue', value: details }).setColor(0x00aaff);
    await ticketChannel.send({ embeds: [embed], content: `${member}, staff will assist.` });

    const triggers = ['not working', 'stopped', 'password', 'broken', 'replacement', 'locked', 'banned'];
    if (triggers.some(kw => details.toLowerCase().includes(kw))) {
      const result = replaceAccount(orderId);
      if (result.success) await ticketChannel.send(`✅ **Auto-replacement:**\n\`\`\`${result.account_data}\`\`\``);
      else await ticketChannel.send(`⚠️ ${result.message}`);
    }
    await interaction.reply({ content: `✅ Ticket created in ${ticketChannel}`, ephemeral: true });
  } catch (err) { console.error(err); await interaction.reply({ content: '❌ Failed to create ticket.', ephemeral: true }); }
});

module.exports = client;
