const { Client, GatewayIntentBits, SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, PermissionFlagsBits } = require('discord.js');
const { authenticator } = require('otplib');
require('dotenv').config();

// Bot configuration
const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages]
});

// Storage for user data
const userData = new Map();

// Rate limiting constants - 6 codes every 7 days
const MAX_CODES_PER_WEEK = 6;
const WEEK_DURATION_MS = 7 * 24 * 60 * 60 * 1000; // 7 days in milliseconds
const COOLDOWN_SECONDS = 30;
const ALERT_CHANNEL_ID = '1412793332584677476'; // Channel for usage alerts
const DAILY_ALERT_THRESHOLD = 3; // Alert when user uses 3+ codes in one day

// Helper function to check if user has admin permissions
function hasAdminPermissions(member) {
    if (!member || !member.permissions) return false;
    
    // Check if user has Administrator permission or Manage Server permission
    return member.permissions.has(PermissionFlagsBits.Administrator) || 
           member.permissions.has(PermissionFlagsBits.ManageGuild) ||
           member.permissions.has(PermissionFlagsBits.ModerateMembers);
}

// Helper function to get or create user data
function getUserData(userId) {
    const currentTime = Date.now();
    
    if (!userData.has(userId)) {
        userData.set(userId, {
            lastRequest: 0,
            weeklyCount: 0,
            weekStartTime: currentTime,
            usedCodes: [],
            dailyUsage: new Map() // Track daily usage
        });
    }
    
    const userInfo = userData.get(userId);
    
    // Reset weekly count if 7 days have passed since the week started
    if (currentTime - userInfo.weekStartTime >= WEEK_DURATION_MS) {
        userInfo.weeklyCount = 0;
        userInfo.weekStartTime = currentTime;
        userInfo.usedCodes = [];
        userInfo.dailyUsage = new Map();
    }
    
    return userInfo;
}

// Helper function to get daily usage count
function getDailyUsage(userInfo) {
    const today = new Date().toDateString();
    if (!userInfo.dailyUsage) {
        userInfo.dailyUsage = new Map();
    }
    return userInfo.dailyUsage.get(today) || 0;
}

// Helper function to increment daily usage
function incrementDailyUsage(userInfo) {
    const today = new Date().toDateString();
    if (!userInfo.dailyUsage) {
        userInfo.dailyUsage = new Map();
    }
    const currentCount = userInfo.dailyUsage.get(today) || 0;
    userInfo.dailyUsage.set(today, currentCount + 1);
    return currentCount + 1;
}

// Function to send usage alert
async function sendUsageAlert(userId, username, dailyCount) {
    try {
        const channel = await client.channels.fetch(ALERT_CHANNEL_ID);
        if (channel) {
            const embed = new EmbedBuilder()
                .setTitle('⚠️ High Usage Alert')
                .setDescription(`User has exceeded daily threshold`)
                .setColor(0xff9900)
                .addFields(
                    { name: 'User', value: `<@${userId}>`, inline: true },
                    { name: 'Username', value: username, inline: true },
                    { name: 'Today\'s Usage', value: `${dailyCount} codes`, inline: true },
                    { name: 'Date', value: new Date().toDateString(), inline: false }
                )
                .setTimestamp();
            
            await channel.send({ embeds: [embed] });
        }
    } catch (error) {
        console.error('Failed to send usage alert:', error);
    }
}

// Helper function to calculate days remaining until reset
function getDaysUntilReset(weekStartTime) {
    const currentTime = Date.now();
    const timeElapsed = currentTime - weekStartTime;
    const timeRemaining = WEEK_DURATION_MS - timeElapsed;
    return Math.ceil(timeRemaining / (24 * 60 * 60 * 1000));
}

// Button interaction handler
client.on('interactionCreate', async interaction => {
    if (interaction.isButton()) {
        if (interaction.customId === 'get_otp_code') {
            const userId = interaction.user.id;
            const currentTime = Date.now() / 1000;
            const userInfo = getUserData(userId);
            
            // Check weekly limit
            if (userInfo.weeklyCount >= MAX_CODES_PER_WEEK) {
                const daysUntilReset = getDaysUntilReset(userInfo.weekStartTime);
                await interaction.reply({
                    content: '⚠️ **Weekly limit exceeded!**\n' +
                             `You can only request ${MAX_CODES_PER_WEEK} codes per week.\n` +
                             `Reset in ${daysUntilReset} day(s).`,
                    flags: 64
                });
                return;
            }
            
            // Check cooldown
            const timeSinceLast = currentTime - userInfo.lastRequest;
            if (timeSinceLast < COOLDOWN_SECONDS) {
                const remainingTime = Math.ceil(COOLDOWN_SECONDS - timeSinceLast);
                await interaction.reply({
                    content: '⏱️ **Please wait!**\n' +
                             `You must wait ${remainingTime} seconds before requesting a new code.`,
                    flags: 64
                });
                return;
            }
            
            // Generate OTP
            const otpSecret = process.env.OTP_SECRET;
            if (!otpSecret) {
                await interaction.reply({
                    content: '❌ Configuration error: OTP secret not found',
                    flags: 64
                });
                return;
            }
            
            const otpCode = authenticator.generate(otpSecret);
            
            // Update user data
            userInfo.lastRequest = currentTime;
            userInfo.weeklyCount += 1;
            userInfo.usedCodes.push({
                code: otpCode,
                timestamp: Date.now()
            });
            
            // Track daily usage and send alert if threshold exceeded
            const dailyCount = incrementDailyUsage(userInfo);
            if (dailyCount >= DAILY_ALERT_THRESHOLD) {
                await sendUsageAlert(userId, interaction.user.username, dailyCount);
            }
            
            // Calculate remaining time for the code
            const remainingTime = 30 - (Math.floor(currentTime) % 30);
            const daysUntilReset = getDaysUntilReset(userInfo.weekStartTime);
            
            // Create embed for the response with bold code display
            const embed = new EmbedBuilder()
                .setTitle('🔐 Two-Factor Authentication Code')
                .setDescription(`## **\`${otpCode}\`**`)
                .setColor(0x5865F2)
                .addFields(
                    { name: '⏰ Expires in', value: `${remainingTime} seconds`, inline: true },
                    { name: '📊 Weekly Usage', value: `${userInfo.weeklyCount}/${MAX_CODES_PER_WEEK}`, inline: true },
                    { name: '🔄 Reset in', value: `${daysUntilReset} day(s)`, inline: true },
                    { name: 'ℹ️ Note', value: 'This code is valid for 30 seconds only', inline: false }
                )
                .setFooter({ text: 'Two-Factor Authentication Code - Private & Secure' });
            
            await interaction.reply({
                embeds: [embed],
                flags: 64
            });
        }
    } else if (interaction.isChatInputCommand()) {
        if (interaction.commandName === 'setup') {
            // Check if user has admin permissions
            if (!hasAdminPermissions(interaction.member)) {
                await interaction.reply({
                    content: '❌ **Access Denied**\nThis command is restricted to administrators and moderators only.',
                    flags: 64
                });
                return;
            }
            
            // Create the main embed
            const embed = new EmbedBuilder()
                .setTitle('🔐 Auto-Login Guide')
                .setDescription('Auto-Login Setup Instructions')
                .setColor(0x2b2d31)
                .addFields(
                    { name: 'Step 1:', value: 'Download DICloak Browser from [here](https://dicloak.com/download)', inline: false },
                    { name: 'Step 2:', value: 'Login to DICloak using the provided credentials', inline: false },
                    { name: 'Step 3:', value: 'Click the button below to get your **Authenticator Verification Code** and enter it:', inline: false }
                );
            
            // Create button
            const button = new ButtonBuilder()
                .setCustomId('get_otp_code')
                .setLabel('Click to Get Code!')
                .setStyle(ButtonStyle.Danger)
                .setEmoji('🔐');
            
            const row = new ActionRowBuilder()
                .addComponents(button);
            
            await interaction.reply({
                embeds: [embed],
                components: [row]
            });
        } else if (interaction.commandName === 'status') {
            const userId = interaction.user.id;
            const userInfo = getUserData(userId);
            
            // Calculate cooldown remaining
            const currentTime = Date.now() / 1000;
            const timeSinceLast = currentTime - userInfo.lastRequest;
            const cooldownRemaining = Math.max(0, Math.ceil(COOLDOWN_SECONDS - timeSinceLast));
            const daysUntilReset = getDaysUntilReset(userInfo.weekStartTime);
            
            const embed = new EmbedBuilder()
                .setTitle('📊 Usage Status')
                .setColor(0x0099ff)
                .addFields(
                    { name: 'Weekly Usage', value: `${userInfo.weeklyCount}/${MAX_CODES_PER_WEEK}`, inline: true },
                    { name: 'Cooldown Remaining', value: cooldownRemaining > 0 ? `${cooldownRemaining} seconds` : 'Ready to use', inline: true },
                    { name: 'Reset in', value: `${daysUntilReset} day(s)`, inline: true }
                );
            
            await interaction.reply({
                embeds: [embed],
                flags: 64
            });
        } else if (interaction.commandName === 'reset') {
            // Check if user has admin permissions
            if (!hasAdminPermissions(interaction.member)) {
                await interaction.reply({
                    content: '❌ **Access Denied**\nThis command is restricted to administrators and moderators only.',
                    flags: 64
                });
                return;
            }
            
            const targetUser = interaction.options.getUser('user');
            const targetUserId = targetUser.id;
            
            // Reset user data
            if (userData.has(targetUserId)) {
                userData.delete(targetUserId);
            }
            
            const embed = new EmbedBuilder()
                .setTitle('🔄 User Reset Complete')
                .setDescription(`Successfully reset weekly usage for **${targetUser.username}**`)
                .setColor(0x00ff00)
                .addFields(
                    { name: 'User', value: `<@${targetUserId}>`, inline: true },
                    { name: 'Status', value: 'Reset to 0/6 codes', inline: true },
                    { name: 'Action by', value: `<@${interaction.user.id}>`, inline: true }
                )
                .setTimestamp();
            
            await interaction.reply({
                embeds: [embed],
                flags: 64
            });
        } else if (interaction.commandName === 'statususer') {
            // Check if user has admin permissions
            if (!hasAdminPermissions(interaction.member)) {
                await interaction.reply({
                    content: '❌ **Access Denied**\nThis command is restricted to administrators and moderators only.',
                    flags: 64
                });
                return;
            }
            
            const targetUser = interaction.options.getUser('user');
            const targetUserId = targetUser.id;
            const userInfo = getUserData(targetUserId);
            
            // Calculate cooldown remaining
            const currentTime = Date.now() / 1000;
            const timeSinceLast = currentTime - userInfo.lastRequest;
            const cooldownRemaining = Math.max(0, Math.ceil(COOLDOWN_SECONDS - timeSinceLast));
            const daysUntilReset = getDaysUntilReset(userInfo.weekStartTime);
            const todayUsage = getDailyUsage(userInfo);
            
            const embed = new EmbedBuilder()
                .setTitle(`📊 Usage Status for ${targetUser.username}`)
                .setColor(0x0099ff)
                .addFields(
                    { name: 'Weekly Usage', value: `${userInfo.weeklyCount}/${MAX_CODES_PER_WEEK}`, inline: true },
                    { name: 'Today\'s Usage', value: `${todayUsage} codes`, inline: true },
                    { name: 'Cooldown Remaining', value: cooldownRemaining > 0 ? `${cooldownRemaining} seconds` : 'Ready to use', inline: true },
                    { name: 'Reset in', value: `${daysUntilReset} day(s)`, inline: true },
                    { name: 'User', value: `<@${targetUserId}>`, inline: true },
                    { name: 'Last Request', value: userInfo.lastRequest > 0 ? `<t:${Math.floor(userInfo.lastRequest)}:R>` : 'Never', inline: true }
                )
                .setTimestamp();
            
            await interaction.reply({
                embeds: [embed],
                flags: 64
            });
        }
    }
});

// Bot ready event
client.on('ready', async () => {
    console.log(`${client.user.tag} has logged into Discord!`);
    console.log(`Bot ID: ${client.user.id}`);
    
    // Register slash commands
    const commands = [
        new SlashCommandBuilder()
            .setName('setup')
            .setDescription('Setup Two-Factor Authentication system (Admin only)')
            .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
        new SlashCommandBuilder()
            .setName('status')
            .setDescription('Show current usage status'),
        new SlashCommandBuilder()
            .setName('reset')
            .setDescription('Reset weekly usage for a specific user (Admin only)')
            .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
            .addUserOption(option =>
                option.setName('user')
                    .setDescription('The user to reset weekly usage for')
                    .setRequired(true)),
        new SlashCommandBuilder()
            .setName('statususer')
            .setDescription('Check usage status for a specific user (Admin only)')
            .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
            .addUserOption(option =>
                option.setName('user')
                    .setDescription('The user to check status for')
                    .setRequired(true))
    ];
    
    try {
        console.log('Started refreshing application (/) commands.');
        await client.application.commands.set(commands);
        console.log(`Successfully reloaded ${commands.length} application (/) commands.`);
    } catch (error) {
        console.error('Error registering commands:', error);
    }
});

// Error handling
client.on('error', console.error);

// Login to Discord
const token = process.env.DISCORD_TOKEN;
if (!token) {
    console.error('❌ Error: Bot token not found in environment variables');
    process.exit(1);
}

client.login(token);
