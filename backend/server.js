const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const mongoose = require('mongoose');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

const User = require('./models/User');
const Role = require('./models/Role');
const Message = require('./models/Message');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "http://localhost:3000" } });

app.use(cors());
app.use(express.json());

const uploadDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir);
app.use('/uploads', express.static(uploadDir));

const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, 'uploads/'),
    filename: (req, file, cb) => cb(null, Date.now() + path.extname(file.originalname))
});
const upload = multer({ storage });

mongoose.connect('mongodb://127.0.0.1:27017/chatapp')
    .then(() => console.log("✅ Database Connected"))
    .catch(err => console.error("❌ DB Error:", err));

// Hierarchy Helper
const getLevel = (roleName) => {
    const levels = { admin: 3, moderator: 2, user: 1, guest: 0 };
    return levels[roleName?.toLowerCase()] || 0;
};

// --- Auth Routes ---
app.post('/api/auth/register', async (req, res) => {
    try {
        const { username, email, password, role } = req.body;
        const roleData = await Role.findOne({ name: role.toLowerCase() });
        const hashedPassword = await bcrypt.hash(password, 10);
        const newUser = new User({ username, email, password: hashedPassword, role: roleData?._id });
        await newUser.save();
        res.status(201).json({ message: "Success" });
    } catch (err) { res.status(500).json({ message: "Registration Failed" }); }
});

app.post('/api/auth/login', async (req, res) => {
    try {
        const { email, password } = req.body;
        const user = await User.findOne({ email }).populate('role');
        if (user && !user.isBanned && await bcrypt.compare(password, user.password)) {
            res.json({ user: { 
                username: user.username, 
                role: user.role?.name || 'guest', 
                permissions: user.role?.permissions || [], 
                isMuted: user.isMuted 
            }});
        } else { res.status(400).json({ message: user?.isBanned ? "BANNED" : "Invalid Login" }); }
    } catch (err) { res.status(500).json({ message: "Login Error" }); }
});

app.post('/api/upload', upload.single('file'), (req, res) => {
    if (!req.file) return res.status(400).json({ message: "No file uploaded" });
    res.json({ url: `http://localhost:5000/uploads/${req.file.filename}` });
});

// --- Socket Logic ---
const onlineUsers = new Set();

io.on('connection', (socket) => {
    Message.find().sort({ createdAt: -1 }).limit(50).then(m => socket.emit('loadMessages', m.reverse()));

    socket.on('userOnline', (username) => {
        socket.username = username;
        onlineUsers.add(username);
        io.emit('updateOnlineStatus', Array.from(onlineUsers));
    });

    socket.on('typing', (username) => socket.broadcast.emit('typing', username));
    socket.on('stop typing', () => socket.broadcast.emit('stop typing'));

    socket.on('chatMessage', async (data) => {
        try {
            const user = await User.findOne({ username: data.user }).populate('role');
            if (user && user.role?.permissions?.includes('send_message') && !user.isMuted) {
                const newMessage = new Message({ 
                    user: data.user, 
                    text: data.text, 
                    fileUrl: data.fileUrl || null,
                    role: user.role.name // Store role name for frontend hierarchy checks
                });
                await newMessage.save();
                io.emit('message', newMessage); 
            }
        } catch (e) { console.error("Msg Error"); }
    });

    socket.on('addReaction', async ({ messageId, emoji, username }) => {
        try {
            const msg = await Message.findById(messageId);
            if (msg) {
                msg.reactions = msg.reactions || [];
                msg.reactions.push({ emoji, user: username });
                await msg.save();
                io.emit('reactionUpdated', { messageId, reactions: msg.reactions });
            }
        } catch (e) { console.error("Reaction Error"); }
    });

    socket.on('editMessage', async ({ id, newText, requester }) => {
        try {
            const user = await User.findOne({ username: requester }).populate('role');
            const msg = await Message.findById(id);
            // Permission logic: Admin/Mod can edit others, Users can ONLY edit own
            const isOwner = msg.user === requester;
            const hasPower = user?.role?.permissions?.includes('edit_message') && getLevel(user.role.name) > getLevel(msg.role);

            if (isOwner || hasPower) {
                const updated = await Message.findByIdAndUpdate(id, { text: newText, isEdited: true }, { new: true });
                io.emit('messageEdited', { id: updated._id, newText: updated.text });
            }
        } catch (e) { console.error("Edit Error"); }
    });

    socket.on('deleteMessage', async ({ id, requester }) => {
        try {
            const user = await User.findOne({ username: requester }).populate('role');
            const msg = await Message.findById(id);
            if (!msg) return;

            const reqLevel = getLevel(user?.role?.name);
            const targetLevel = getLevel(msg.role);

            // Hierarchy Guard: Must be higher rank to delete someone else's message
            if (msg.user === requester || (reqLevel > targetLevel && user.role.permissions.includes('delete_message'))) {
                await Message.findByIdAndDelete(id);
                io.emit('messageDeleted', id);
            }
        } catch (e) { console.error("Delete Error"); }
    });

    socket.on('banUser', async ({ target, requester }) => {
        try {
            const adminUser = await User.findOne({ username: requester }).populate('role');
            const targetUser = await User.findOne({ username: target }).populate('role');
            
            const reqLevel = getLevel(adminUser?.role?.name);
            const targetLevel = getLevel(targetUser?.role?.name);

            if (reqLevel > targetLevel && adminUser.role.permissions.includes('ban_user')) {
                await User.findOneAndUpdate({ username: target }, { isBanned: true });
                io.emit('userBanned', target);
            }
        } catch (e) { console.error("Ban Error"); }
    });

    socket.on('disconnect', () => {
        onlineUsers.delete(socket.username);
        io.emit('updateOnlineStatus', Array.from(onlineUsers));
    });
});

server.listen(5000, () => console.log('🚀 Hierarchical Server running on 5000'));