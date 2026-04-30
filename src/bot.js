const { Client, GatewayIntentBits, Partials, SlashCommandBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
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
//  AUTO - WELCOME
// ===============================
client.on('guildMemberAdd', async member => {
  const channel = member.guild.channels.cache.find(c => c.name === '👋・welcome');
  if (!channel) return;
  channel.send({ embeds: [new EmbedBuilder().setTitle(`👋 Welcome to ${member.guild.name}!`).setDescription(`${member.user} glad you're here.\n🔹 Check stock in #📊・live-stock\n🔹 Click the button in #🎫・create-ticket for support\n🔹 Leave a review with \`/vouch\``).setColor(0x00ff00).setThumbnail(member.user.displayAvatarURL())] }).catch(() => {});
});

// ===============================
//  BOT READY & SLASH COMMANDS
// ===============================
client.once('ready', async () => {
  console.log(`Bot logged in as ${client.user.tag}`);

  const commands = [
    // Keep /ticket for those who prefer slash commands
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
  const staffOnly = { id: guild.id, deny: [PermissionFlagsBits.ViewChannel] }; // hide for everyone, then manually allow staff
  return { everyoneDeny, everyoneViewOnly, everyoneAllow, buyerAllow, staffAllow, staffOnly };
}

// ===============================
//  FUNCTION: post button messages
// ===============================
async function postButtonMessages(guild) {
  // Ticket button message
  const ticketButtonRow = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('open_ticket_btn').setLabel('Open Ticket').setStyle(ButtonStyle.Primary).setEmoji('🎫')
  );
  const ticketChannel = guild.channels.cache.find(c => c.name === '🎫・create-ticket');
  if (ticketChannel) {
    // Delete old bot messages to avoid duplicates
    const messages = await ticketChannel.messages.fetch({ limit: 10 });
    await Promise.all(messages.filter(m => m.author.id === client.user.id).map(m => m.delete().catch(() => {})));
    await ticketChannel.send({ content: '**Need help?** Click the button below to open a private support ticket.', components: [ticketButtonRow] }).catch(() => {});
  }

  // Get Access button message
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
    // --- /setup ---
    if (interaction.commandName === 'setup') {
      if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
        return interaction.reply({ content: '❌ Only server admins can use this.', ephemeral: true });
      }
      await interaction.deferReply({ ephemeral: true });
      const guild = interaction.guild;

      try {
        // Roles – only create if they don't exist
        const buyerRole = guild.roles.cache.find(r => r.name === 'Buyer') || await guild.roles.create({ name: 'Buyer', color: 'Green' });
        const vipRole = guild.roles.cache.find(r => r.name === 'VIP') || await guild.roles.create({ name: 'VIP', color: 'Gold' });
        const staffRole = guild.roles.cache.find(r => r.name === 'Staff') || await guild.roles.create({ name: 'Staff', color: 'Blue' });

        // Categories – only create if not present
        const findOrCreateCategory = async (name) => guild.channels.cache.find(c => c.name === name && c.type === ChannelType.GuildCategory) || await guild.channels.create({ name, type: ChannelType.GuildCategory });
        const welcomeCat = await findOrCreateCategory('📌 WELCOME & INFO');
        const stockCat = await findOrCreateCategory('💸 STOCK & PROOF');
        const supportCat = await findOrCreateCategory('🛠️ SUPPORT AREA');
        const premiumCat = await findOrCreateCategory('🔑 PREMIUM LOUNGE');

        const { everyoneDeny, everyoneViewOnly, everyoneAllow, buyerAllow, staffAllow, staffOnly } = getCorrectOverwrites(guild, buyerRole, staffRole);

        // Channel creation with checks
        const findOrCreateChannel = async (name, parent, overwrites) => {
          const existing = guild.channels.cache.find(c => c.name === name && c.type === ChannelType.GuildText);
          if (existing) return existing;
          return await guild.channels.create({ name, type: ChannelType.GuildText, parent: parent.id, permissionOverwrites: overwrites }).catch(() => null);
        };

        const welcomeCh = await findOrCreateChannel('👋・welcome', welcomeCat, [everyoneViewOnly, staffAllow]);
        const getAccessCh = await findOrCreateChannel('🔒・get-access', welcomeCat, [everyoneViewOnly, staffAllow]);
        const annCh = await findOrCreateChannel('📢・announcements', welcomeCat, [everyoneViewOnly, staffAllow]);
        const liveStockCh = await findOrCreateChannel('📊・live-stock', stockCat, [everyoneViewOnly, staffAllow]);
        // Vouch channel: only buyers and staff can send
        const vouchCh = await findOrCreateChannel('⭐・vouches', stockCat, [everyoneViewOnly, buyerAllow, staffAllow]);
        const proofCh = await findOrCreateChannel('📸・service-proof', stockCat, [staffOnly, staffAllow]);
        const ticketCh = await findOrCreateChannel('🎫・create-ticket', supportCat, [everyoneViewOnly, staffAllow]); // read-only, button only
        const faqCh = await findOrCreateChannel('❓・faq', supportCat, [everyoneViewOnly, staffAllow]);
        const premChat = await findOrCreateChannel('💎・premium-chat', premiumCat, [everyoneDeny, buyerAllow, staffAllow]);
        const giveawaysCh = await findOrCreateChannel('🎁・giveaways', premiumCat, [everyoneDeny, buyerAllow, staffAllow]);
        const outageCh = await findOrCreateChannel('🔔・outage-alerts', premiumCat, [everyoneDeny, buyerAllow, staffAllow]);

        // Set slowmode on vouch channel (30 seconds)
        if (vouchCh) await vouchCh.setRateLimitPerUser(30).catch(() => {});

        // Save IDs
        if (liveStockCh) setSetting('stock_channel_id', liveStockCh.id);
        if (vouchCh) setSetting('vouch_channel_id', vouchCh.id);
        setSetting('ticket_category_id', supportCat.id);
        setSetting('buyer_role_id', buyerRole.id);
        setSetting('vip_role_id', vipRole.id);
        setSetting('staff_role_id', staffRole.id);
        setSetting('guild_id', guild.id);

        // Post button messages
        await postButtonMessages(guild);

        if (welcomeCh) {
          await welcomeCh.send({ embeds: [new EmbedBuilder().setTitle('🏆 Welcome to DAN1XSW PREMIUM STORE').setDescription('Your #1 source for premium accounts.\n\n**Click the button in #🎫・create-ticket for support**\n**Verify your purchase in #🔒・get-access**').setColor(0x00ff00)] }).catch(() => {});
        }

        await interaction.editReply({ content: '✅ **Setup complete!**\nAll channels, roles, and permissions updated.\nButtons have been posted.\nUse `/fixperms` anytime to reset permissions.', ephemeral: true });
        setTimeout(() => updateStockMessage(client), 2000);
      } catch (e) {
        console.error(e);
        await interaction.editReply({ content: '❌ Setup failed. Check logs.', ephemeral: true }).catch(() => {});
      }
    }

    // --- /fixperms ---
    if (interaction.commandName === 'fixperms') {
      if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
        return interaction.reply({ content: '❌ Only server admins can use this.', ephemeral: true });
      }
      await interaction.deferReply({ ephemeral: true });
      const guild = interaction.guild;
      try {
        const buyerRole = guild.roles.cache.find(r => r.name === 'Buyer') || guild.roles.cache.get(getSetting('buyer_role_id'));
        const staffRole = guild.roles.cache.find(r => r.name === 'Staff') || guild.roles.cache.get(getSetting('staff_role_id'));
        if (!buyerRole || !staffRole) {
          return interaction.editReply({ content: '❌ Roles not found. Run `/setup` first.' });
        }

        const { everyoneDeny, everyoneViewOnly, everyoneAllow, buyerAllow, staffAllow, staffOnly } = getCorrectOverwrites(guild, buyerRole, staffRole);

        const channelPerms = {
          '👋・welcome': [everyoneViewOnly, staffAllow],
          '🔒・get-access': [everyoneViewOnly, staffAllow],
          '📢・announcements': [everyoneViewOnly, staffAllow],
          '📊・live-stock': [everyoneViewOnly, staffAllow],
          '⭐・vouches': [everyoneViewOnly, buyerAllow, staffAllow],
          '📸・service-proof': [staffOnly, staffAllow],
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
            await channel.permissionOverwrites.set(overwrites, 'Automatic fix').then(() => fixed++).catch(e => console.error(`Could not fix ${name}:`, e.message));
          }
        }

        // Also set slowmode on vouches
        const vouchCh = guild.channels.cache.find(c => c.name === '⭐・vouches' && c.type === ChannelType.GuildText);
        if (vouchCh) await vouchCh.setRateLimitPerUser(30).catch(() => {});

        // Repost buttons
        await postButtonMessages(guild);

        await interaction.editReply({ content: `✅ Fixed **${fixed}** channels. Slowmode set on vouches. Buttons reposted.`, ephemeral: true });
      } catch (e) {
        console.error(e);
        await interaction.editReply({ content: '❌ Error fixing permissions.', ephemeral: true }).catch(() => {});
      }
    }

    // --- /postbuttons (manual button repost) ---
    if (interaction.commandName === 'postbuttons') {
      if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
        return interaction.reply({ content: '❌ Admin only.', ephemeral: true });
      }
      await interaction.deferReply({ ephemeral: true });
      try {
        await postButtonMessages(interaction.guild);
        await interaction.editReply({ content: '✅ Buttons posted!', ephemeral: true });
      } catch (e) {
        console.error(e);
        await interaction.editReply({ content: '❌ Failed to post buttons.', ephemeral: true }).catch(() => {});
      }
    }

    // --- /ticket (still usable as slash command) ---
    if (interaction.commandName === 'ticket') {
      const modal = new ModalBuilder().setCustomId('ticket_modal').setTitle('Support Ticket')
        .addComponents(
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('order_id').setLabel('Your SellAuth Order ID').setStyle(TextInputStyle.Short).setRequired(true)),
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('details').setLabel('Detailed description').setStyle(TextInputStyle.Paragraph).setValue(interaction.options.getString('issue') || '').setRequired(false))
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
        await interaction.reply({ content: '✅ Review posted!', ephemeral: true });
      } else {
        await interaction.reply({ content: 'Review saved, but vouch channel missing.', ephemeral: true });
      }
    }

    // --- /stock ---
    if (interaction.commandName === 'stock') {
      if (!interaction.member.permissions.has('Administrator')) return interaction.reply({ content: '❌ Only admins.', ephemeral: true });
      await updateStockMessage(client);
      await interaction.reply({ content: 'Stock embed updated!', ephemeral: true });
    }

    // --- /addstock ---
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
      } catch (err) { console.error(err); await interaction.reply({ content: '❌ Error.', ephemeral: true }).catch(() => {}); }
    }
  }

  // ===============================
  //  BUTTON INTERACTIONS
  // ===============================
  if (interaction.isButton()) {
    if (interaction.customId === 'open_ticket_btn') {
      // Show ticket modal
      const modal = new ModalBuilder().setCustomId('ticket_modal').setTitle('Support Ticket')
        .addComponents(
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('order_id').setLabel('Your SellAuth Order ID').setStyle(TextInputStyle.Short).setRequired(true)),
          new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('details').setLabel('Describe your issue').setStyle(TextInputStyle.Paragraph).setRequired(true))
        );
      return interaction.showModal(modal);
    }

    if (interaction.customId === 'get_access_btn') {
      // Show a modal asking for order ID to verify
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
    // Ticket modal
    if (interaction.customId === 'ticket_modal') {
      const orderId = interaction.fields.getTextInputValue('order_id');
      const details = interaction.fields.getTextInputValue('details');
      const order = getOrderByOrderId(orderId);
      if (!order) return interaction.reply({ content: '❌ Order not found. Please double‑check the ID.', ephemeral: true });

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
      } catch (err) { console.error(err); await interaction.reply({ content: '❌ Failed to create ticket.', ephemeral: true }).catch(() => {}); }
    }

    // Verification modal
    if (interaction.customId === 'verify_modal') {
      const orderId = interaction.fields.getTextInputValue('verify_order_id');
      const order = getOrderByOrderId(orderId);
      if (!order) return interaction.reply({ content: '❌ Order not found. Please check the ID.', ephemeral: true });

      // Check if this Discord user is already linked to this order?
      // We can just give them the Buyer role
      const buyerRoleId = getSetting('buyer_role_id');
      const buyerRole = interaction.guild.roles.cache.get(buyerRoleId);
      if (!buyerRole) return interaction.reply({ content: '❌ Buyer role not set up. Contact staff.', ephemeral: true });

      const member = interaction.member;
      try {
        await member.roles.add(buyerRole, 'Purchase verified');
        // Optionally link Discord ID to order in DB
        db.prepare('UPDATE orders SET discord_user_id = ? WHERE order_id = ?').run(member.id, orderId);
        await interaction.reply({ content: '✅ You have been verified! Welcome to the premium area.', ephemeral: true });
      } catch (e) {
        console.error(e);
        await interaction.reply({ content: '❌ Could not assign role. Ensure the bot has Manage Roles permission and its role is above Buyer.', ephemeral: true });
      }
    }
  }
});

module.exports = client;