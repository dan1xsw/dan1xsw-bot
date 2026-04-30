const { Client, GatewayIntentBits, Partials, SlashCommandBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, ChannelType, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { getOrderByOrderId, addVouch, db } = require('./database');
const { replaceAccount } = require('./inventory');
const { updateStockMessage } = require('./stockMessage');

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent, GatewayIntentBits.GuildMembers], partials: [Partials.Channel] });

client.once('ready', async () => {
  console.log(`Bot logged in as ${client.user.tag}`);
  const commands = [
    new SlashCommandBuilder().setName('ticket').setDescription('Open a support ticket').addStringOption(opt => opt.setName('issue').setDescription('Brief description').setRequired(true)),
    new SlashCommandBuilder().setName('vouch').setDescription('Leave a review').addIntegerOption(opt => opt.setName('rating').setDescription('1-5 stars').setRequired(true).setMinValue(1).setMaxValue(5)).addStringOption(opt => opt.setName('comment').setDescription('Your experience').setRequired(true)),
    new SlashCommandBuilder().setName('stock').setDescription('Show current stock (staff only)'),
    new SlashCommandBuilder().setName('addstock').setDescription('Add accounts (Admin only)').addStringOption(opt => opt.setName('product').setDescription('Product name').setRequired(true)).addStringOption(opt => opt.setName('accounts').setDescription('email:pass per line').setRequired(true))
  ];
  const guild = client.guilds.cache.get(process.env.GUILD_ID);
  if (guild) { await guild.commands.set(commands); console.log('Slash commands registered.'); }
});

client.on('interactionCreate', async interaction => {
  if (interaction.isChatInputCommand()) {
    if (interaction.commandName === 'ticket') {
      const modal = new ModalBuilder().setCustomId('ticket_modal').setTitle('Support Ticket').addComponents(
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('order_id').setLabel('Your SellAuth Order ID').setStyle(TextInputStyle.Short).setRequired(true)),
        new ActionRowBuilder().addComponents(new TextInputBuilder().setCustomId('details').setLabel('Detailed description').setStyle(TextInputStyle.Paragraph).setValue(interaction.options.getString('issue')).setRequired(true))
      );
      await interaction.showModal(modal);
    }
    if (interaction.commandName === 'vouch') {
      const rating = interaction.options.getInteger('rating');
      const comment = interaction.options.getString('comment');
      addVouch(interaction.user.id, interaction.user.username, rating, comment);
      const vouchChannel = client.channels.cache.get(process.env.VOUCH_CHANNEL_ID);
      if (vouchChannel) {
        const embed = new EmbedBuilder().setAuthor({ name: interaction.user.username, iconURL: interaction.user.displayAvatarURL() }).setTitle(`${rating}⭐ Review`).setDescription(comment).setColor(0x00ff00).setTimestamp();
        await vouchChannel.send({ embeds: [embed] });
        await interaction.reply({ content: '✅ Review posted!', ephemeral: true });
      } else await interaction.reply({ content: 'Review saved, but vouch channel missing.', ephemeral: true });
    }
    if (interaction.commandName === 'stock') {
      if (!interaction.member.permissions.has('Administrator')) return interaction.reply({ content: '❌ Only admins.', ephemeral: true });
      await updateStockMessage(client);
      await interaction.reply({ content: 'Stock embed updated!', ephemeral: true });
    }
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
  }
  if (interaction.isModalSubmit() && interaction.customId === 'ticket_modal') {
    const orderId = interaction.fields.getTextInputValue('order_id');
    const details = interaction.fields.getTextInputValue('details');
    const order = getOrderByOrderId(orderId);
    if (!order) return interaction.reply({ content: '❌ Order not found.', ephemeral: true });
    const guild = interaction.guild;
    const member = interaction.member;
    const parentChannel = guild.channels.cache.get(process.env.TICKET_CATEGORY_ID) || interaction.channel;
    try {
      let ticketChannel;
      if (parentChannel.type === ChannelType.GuildText) {
        const msg = await parentChannel.send(`🎫 Ticket for ${member}`);
        ticketChannel = await msg.startThread({ name: `ticket-${member.user.username}`, autoArchiveDuration: 1440 });
        await msg.delete();
      } else {
        ticketChannel = await guild.channels.create({ name: `ticket-${member.user.username}`, type: ChannelType.GuildText, parent: parentChannel.id, permissionOverwrites: [
          { id: guild.id, deny: ['ViewChannel'] },
          { id: member.id, allow: ['ViewChannel', 'SendMessages'] },
          { id: client.user.id, allow: ['ViewChannel', 'SendMessages'] }
        ]});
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
  }
});

module.exports = client;
