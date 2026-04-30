const { Client, GatewayIntentBits, Partials, SlashCommandBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, PermissionFlagsBits, MessageFlags } = require('discord.js');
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

process.on('unhandledRejection', err => console.error('Unhandled rejection:', err));
process.on('uncaughtException', err => console.error('Uncaught exception:', err));

// ===============================
//  AUTO-WELCOME
// ===============================
client.on('guildMemberAdd', async member => {
  const channel = member.guild.channels.cache.find(c => c.name === '👋・welcome');
  if (!channel) return;
  channel.send({
    embeds: [new EmbedBuilder()
      .setTitle(`👋 Welcome to ${member.guild.name}!`)
      .setDescription(`${member.user} glad you're here.\n🔹 Check stock in #📊・live-stock\n🔹 Click the button in #🎫・create-ticket for support\n🔹 Leave a review with \`/vouch\``)
      .setColor(0x00ff00)
      .setThumbnail(member.user.displayAvatarURL())
    ]
  }).catch(() => {});
});

// ===============================
//  BOT READY & SLASH COMMANDS
// ===============================
client.once('ready', async () => {
  console.log(`Bot logged in as ${client.user.tag}`);

  const commands = [
    new SlashCommandBuilder().setName('ticket').setDescription('Open a support ticket')
      .addStringOption(opt => opt.setName('issue').setDescription('Brief description').setRequired(false)),
    new SlashCommandBuilder().setName('vouch').setDescription('Leave a review')
      .addIntegerOption(opt => opt.setName('rating').setDescription('1-5 stars').setRequired(true).setMinValue(1).setMaxValue(5))
      .addStringOption(opt => opt.setName('comment').setDescription('Your experience').setRequired(true)),
    new SlashCommandBuilder().setName('stock').setDescription('Refresh stock embed (admin only)'),
    new SlashCommandBuilder().setName('addstock').setDescription('Add accounts (Admin only)')
      .addStringOption(opt => opt.setName('product').setDescription('Product name').setRequired(true))
      .addStringOption(opt => opt.setName('accounts').setDescription('email:pass per line').setRequired(true)),
    new SlashCommandBuilder().setName('setup').setDescription('🛠️ Automatically create the entire server layout (Admin only)'),
    new SlashCommandBuilder().setName('fixperms').setDescription('🔧 Fix permissions and update buttons (Admin only)'),
    new SlashCommandBuilder().setName('postbuttons').setDescription('📌 Repost the ticket and access buttons (Admin only)')
  ];

  for (const guild of client.guilds.cache) {
    await guild[1].commands.set(commands);
  }
  console.log('Slash commands registered.');
});

// ===============================
//  HELPER: permission overwrites
// ===============================
function getCorrectOverwrites(guild, buyerRole, staffRole) {
  const everyoneDeny = { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] };
  const everyoneViewOnly = { id: guild.id, allow: [PermissionFlagsBits.ViewChannel], deny: [PermissionFlagsBits.SendMessages] };
  const everyoneAllow = { id: guild.id, allow: [PermissionFlagsBits.ViewChannel | PermissionFlagsBits.SendMessages] };
  const buyerAllow = { id: buyerRole.id, allow: [PermissionFlagsBits.ViewChannel | PermissionFlagsBits.SendMessages] };
  const staffAllow = { id: staffRole.id, allow: [PermissionFlagsBits.ViewChannel | PermissionFlagsBits.SendMessages] };
  return { everyoneDeny, everyoneViewOnly, everyoneAllow, buyerAllow, staffAllow };
}

// ===============================
//  FUNCTION: post button messages
// ===============================
async function postButtonMessages(guild) {
  const ticketButtonRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('open_ticket_btn').setLabel('Open Ticket').setStyle(ButtonStyle.Primary).setEmoji('🎫')
  );
  const ticketChannel = guild.channels.cache.find(c => c.name === '🎫・create-ticket');
  if (ticketChannel) {
    const messages = await ticketChannel.messages.fetch({ limit: 10 });
    await Promise.all(messages.filter(m => m.author.id === client.user.id).map(m => m.delete().catch(() => {})));
    await ticketChannel.send({ content: '**Need help?** Click the button below to open a private support ticket.', components: [ticketButtonRow] }).catch(() => {});
  }

  const accessButtonRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('get_access_btn').setLabel('Verify Purchase').setStyle(ButtonStyle.Success).setEmoji('🔒')
  );
  const accessChannel = guild.channels.cache.find(c => c.name === '🔒・get-access');
  if (accessChannel) {
    const messages = await accessChannel.messages.fetch({ limit: 10 });
    await Promise.all(messages.filter(m => m.author.id === client.user.id).map(m => m.delete().catch(() => {})));
    await accessChannel.send({ content: '**Get your @Buyer role**\nClick the button below and enter your SellAuth order ID.', components: [accessButtonRow] }).catch(() => {});
  }
}

// ===============================
//  SLASH COMMAND HANDLERS
// ===============================
client.on('interactionCreate', async interaction => {
  if (interaction.isChatInputCommand()) {
    const ephemeral = MessageFlags.Ephemeral;

    // --- /setup ---
    if (interaction.commandName === 'setup') {
      if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
        return interaction.reply({ content: '❌ Only server admins can use this.', flags: ephemeral });
      }
      await interaction.deferReply({ flags: ephemeral });
      const guild = interaction.guild;
      try {
        // Roles
        const buyerRole = guild.roles.cache.find(r => r.name === 'Buyer') || await guild.roles.create({ name: 'Buyer', color: 'Green' });
        const vipRole = guild.roles.cache.find(r => r.name === 'VIP') || await guild.roles.create({ name: 'VIP', color: 'Gold' });
        const staffRole = guild.roles.cache.find(r => r.name === 'Staff') || await guild.roles.create({ name: 'Staff', color: 'Blue' });

        // Categories
        const findOrCreateCategory = async (name) => guild.channels.cache.find(c => c.name === name && c.type === ChannelType.GuildCategory) || await guild.channels.create({ name, type: ChannelType.GuildCategory });
        const welcomeCat = await findOrCreateCategory('📌 WELCOME & INFO');
        const stockCat = await findOrCreateCategory('💸 STOCK & PROOF');
        const supportCat = await findOrCreateCategory('🛠️ SUPPORT AREA');
        const premiumCat = await findOrCreateCategory('🔑 PREMIUM LOUNGE');

        const { everyoneDeny, everyoneViewOnly, everyoneAllow, buyerAllow, staffAllow } = getCorrectOverwrites(guild, buyerRole, staffRole);

        const findOrCreateChannel = async (name, parent, overwrites) => {
          const existing = guild.channels.cache.find(c => c.name === name && c.type === ChannelType.GuildText);
          if (existing) return existing;
          return await guild.channels.create({ name, type: ChannelType.GuildText, parent: parent.id, permissionOverwrites: overwrites }).catch(() => null);
        };

        const welcomeCh = await findOrCreateChannel('👋・welcome', welcomeCat, [everyoneViewOnly, staffAllow]);
        const getAccessCh = await findOrCreateChannel('🔒・get-access', welcomeCat, [everyoneViewOnly, staffAllow]);
        const annCh = await findOrCreateChannel('📢・announcements', welcomeCat, [everyoneViewOnly, staffAllow]);
        const liveStockCh = await findOrCreateChannel('📊・live-stock', stockCat, [everyoneViewOnly, staffAllow]);
        const vouchCh = await findOrCreateChannel('⭐・vouches', stockCat, [everyoneViewOnly, buyerAllow, staffAllow]);
        const proofCh = await findOrCreateChannel('📸・service-proof', stockCat, [staffAllow]); // staff only
        const ticketCh = await findOrCreateChannel('🎫・create-ticket', supportCat, [everyoneViewOnly, staffAllow]);
        const faqCh = await findOrCreateChannel('❓・faq', supportCat, [everyoneViewOnly, staffAllow]);
        const premChat = await findOrCreateChannel('💎・premium-chat', premiumCat, [everyoneDeny, buyerAllow, staffAllow]);
        const giveawaysCh = await findOrCreateChannel('🎁・giveaways', premiumCat, [everyoneDeny, buyerAllow, staffAllow]);
        const outageCh = await findOrCreateChannel('🔔・outage-alerts', premiumCat, [everyoneDeny, buyerAllow, staffAllow]);

        if (vouchCh) await vouchCh.setRateLimitPerUser(30).catch(() => {});

        // Save IDs
        if (liveStockCh) setSetting('stock_channel_id', liveStockCh.id);
        if (vouchCh) setSetting('vouch_channel_id', vouchCh.id);
        setSetting('ticket_category_id', supportCat.id);
        setSetting('buyer_role_id', buyerRole.id);
        setSetting('vip_role_id', vipRole.id);
        setSetting('staff_role_id', staffRole.id);
        setSetting('guild_id', guild.id);

        await postButtonMessages(guild);

        if (welcomeCh) {
          await welcomeCh.send({ embeds: [new EmbedBuilder().setTitle('🏆 Welcome to DAN1XSW PREMIUM STORE').setDescription('Your #1 source for premium accounts.\n\n**Click the button in #🎫・create-ticket for support**\n**Verify your purchase in #🔒・get-access**').setColor(0x00ff00)] }).catch(() => {});
        }

        await interaction.editReply({ content: '✅ Setup complete!', flags: ephemeral });
        setTimeout(() => updateStockMessage(client), 2000);
      } catch (e) {
        console.error(e);
        await interaction.editReply({ content: '❌ Setup failed. Check logs.', flags: ephemeral }).catch(() => {});
      }
    }

    // --- /fixperms ---
    if (interaction.commandName === 'fixperms') {
      if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
        return interaction.reply({ content: '❌ Only server admins can use this.', flags: ephemeral });
      }
      await interaction.deferReply({ flags: ephemeral });
      const guild = interaction.guild;
      try {
        const buyerRole = guild.roles.cache.find(r => r.name === 'Buyer') || guild.roles.cache.get(getSetting('buyer_role_id'));
        const staffRole = guild.roles.cache.find(r => r.name === 'Staff') || guild.roles.cache.get(getSetting('staff_role_id'));
        if (!buyerRole || !staffRole) {
          return interaction.editReply({ content: '❌ Roles not found. Run `/setup` first.', flags: ephemeral });
        }

        const { everyoneDeny, everyoneViewOnly, everyoneAllow, buyerAllow, staffAllow } = getCorrectOverwrites(guild, buyerRole, staffRole);
        const channelPerms = {
          '👋・welcome': [everyoneViewOnly, staffAllow],
          '🔒・get-access': [everyoneViewOnly, staffAllow],
          '📢・announcements': [everyoneViewOnly, staffAllow],
          '📊・live-stock': [everyoneViewOnly, staffAllow],
          '⭐・vouches': [everyoneViewOnly, buyerAllow, staffAllow],
          '📸・service-proof': [staffAllow],
          '🎫・create-ticket': [everyoneViewOnly, staffAllow],
          '❓・faq': [everyoneViewOnly, staffAllow],
          '💎・premium-chat': [everyoneDeny, buyerAllow, staffAllow],
          '🎁・giveaways': [everyoneDeny, buyerAllow, staffAllow],
          '🔔・outage-alerts': [everyoneDeny, buyerAllow, staffAllow]
        };

        let fixed = 0;
        for (const [name, overwrites] of Object.entries(channelPerms)) {
          const channel = guild.channels.cache.find(c => c.name === name && c.type === ChannelType.GuildText);
          if (channel) {
            try {
              // Grant bot explicit access to the channel before trying to edit perms? simpler: just attempt to set
              await channel.permissionOverwrites.set(overwrites, 'Automatic fix').then(() => fixed++).catch(err => console.error(`Could not fix ${name}:`, err.message));
            } catch (err) {}
          }
        }

        const vouchCh = guild.channels.cache.find(c => c.name === '⭐・vouches' && c.type === ChannelType.GuildText);
        if (vouchCh) await vouchCh.setRateLimitPerUser(30).catch(() => {});

        await postButtonMessages(guild);
        await interaction.editReply({ content: `✅ Fixed **${fixed}** channels. Buttons reposted.`, flags: ephemeral });
      } catch (e) {
        console.error(e);
        await interaction.editReply({ content: '❌ Error fixing permissions.', flags: ephemeral }).catch(() => {});
      }
    }

    // --- /postbuttons ---
    if (interaction.commandName === 'postbuttons') {
      if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
        return interaction.reply({ content: '❌ Admin only.', flags: ephemeral });
      }
      await interaction.deferReply({ flags: ephemeral });
      try {
        await postButtonMessages(interaction.guild);
        await interaction.editReply({ content: '✅ Buttons posted!', flags: ephemeral });
      } catch (e) {
        console.error(e);
        await interaction.editReply({ content: '❌ Failed.', flags: ephemeral }).catch(() => {});
      }
    }

    // --- /ticket ---
    if (interaction.commandName === 'ticket') {
      const modal = new ModalBuilder().setCustomId('ticket_modal').setTitle('Support Ticket')
        .addComponents(
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('order_id').setLabel('Your SellAuth Order ID').setStyle(TextInputStyle.Short).setRequired(true)),
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('details').setLabel('Describe your issue').setStyle(TextInputStyle.Paragraph).setValue(interaction.options.getString('issue') || '').setRequired(true))
        );
      return interaction.showModal(modal);
    }

    // --- /vouch ---
    if (interaction.commandName === 'vouch') {
      const rating = interaction.options.getInteger('rating');
      const comment = interaction.options.getString('comment');
      addVouch(interaction.user.id, interaction.user.username, rating, comment);
      const vouchChannelId = getSetting('vouch_channel_id') || process.env.VOUCH_CHANNEL_ID;
      const vouchChannel = client.channels.cache.get(vouchChannelId);
      if (vouchChannel) {
        const embed = new EmbedBuilder().setAuthor({ name: interaction.user.username, iconURL: interaction.user.displayAvatarURL() }).setTitle(`${rating}⭐ Review`).setDescription(comment).setColor(0x00ff00).setTimestamp();
        await vouchChannel.send({ embeds: [embed] }).catch(() => {});
        await interaction.reply({ content: '✅ Review posted!', flags: ephemeral });
      } else {
        await interaction.reply({ content: 'Review saved, but vouch channel missing.', flags: ephemeral });
      }
    }

    // --- /stock ---
    if (interaction.commandName === 'stock') {
      if (!interaction.member.permissions.has('Administrator')) return interaction.reply({ content: '❌ Only admins.', flags: ephemeral });
      await updateStockMessage(client);
      await interaction.reply({ content: 'Stock embed updated!', flags: ephemeral });
    }

    // --- /addstock ---
    if (interaction.commandName === 'addstock') {
      if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) return interaction.reply({ content: '❌ Admin only.', flags: ephemeral });
      const product = interaction.options.getString('product');
      const raw = interaction.options.getString('accounts');
      const accounts = raw.split('\n').map(l => l.trim()).filter(l => l.length > 0);
      if (accounts.length === 0) return interaction.reply({ content: '❌ No accounts.', flags: ephemeral });
      const insert = db.prepare('INSERT INTO inventory (product_name, account_data) VALUES (?, ?)');
      const insertMany = db.transaction(accs => { for (const a of accs) insert.run(product, a); });
      try {
        insertMany(accounts);
        await updateStockMessage(client);
        await interaction.reply({ content: `✅ Added ${accounts.length} accounts to **${product}**.`, flags: ephemeral });
      } catch (err) { console.error(err); await interaction.reply({ content: '❌ Error.', flags: ephemeral }).catch(() => {}); }
    }
  }

  // ===============================
  //  BUTTON INTERACTIONS
  // ===============================
  if (interaction.isButton()) {
    if (interaction.customId === 'open_ticket_btn') {
      const modal = new ModalBuilder().setCustomId('ticket_modal').setTitle('Support Ticket')
        .addComponents(
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('order_id').setLabel('Your SellAuth Order ID').setStyle(TextInputStyle.Short).setRequired(true)),
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('details').setLabel('Describe your issue').setStyle(TextInputStyle.Paragraph).setRequired(true))
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'get_access_btn') {
      const modal = new ModalBuilder().setCustomId('verify_modal').setTitle('Verify Purchase')
        .addComponents(
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('verify_order_id').setLabel('Enter your SellAuth Order ID').setStyle(TextInputStyle.Short).setRequired(true))
        );
      return interaction.showModal(modal);
    }
  }

  // ===============================
  //  MODAL SUBMITS
  // ===============================
  if (interaction.isModalSubmit()) {
    const ephemeral = MessageFlags.Ephemeral;

    if (interaction.customId === 'ticket_modal') {
      const orderId = interaction.fields.getTextInputValue('order_id');
      const details = interaction.fields.getTextInputValue('details');
      const order = getOrderByOrderId(orderId);
      if (!order) return interaction.reply({ content: '❌ Order not found.', flags: ephemeral });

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

        await interaction.reply({ content: `✅ Ticket created in ${ticketChannel}`, flags: ephemeral });
      } catch (err) { console.error(err); await interaction.reply({ content: '❌ Failed to create ticket.', flags: ephemeral }).catch(() => {}); }
    }

    if (interaction.customId === 'verify_modal') {
      const orderId = interaction.fields.getTextInputValue('verify_order_id');
      const order = getOrderByOrderId(orderId);
      if (!order) return interaction.reply({ content: '❌ Order not found.', flags: ephemeral });

      const buyerRoleId = getSetting('buyer_role_id');
      const buyerRole = interaction.guild.roles.cache.get(buyerRoleId);
      if (!buyerRole) return interaction.reply({ content: '❌ Buyer role not set up.', flags: ephemeral });

      const member = interaction.member;
      try {
        await member.roles.add(buyerRole, 'Purchase verified');
        db.prepare('UPDATE orders SET discord_user_id = ? WHERE order_id = ?').run(member.id, orderId);
        await interaction.reply({ content: '✅ You have been verified! Welcome to the premium area.', flags: ephemeral });
      } catch (e) {
        console.error(e);
        await interaction.reply({ content: '❌ Could not assign role. Ensure the bot has Manage Roles permission and its role is above Buyer.', flags: ephemeral });
      }
    }
  }
});

module.exports = client;