import React, { useState, useEffect, useRef } from 'react';
import io from 'socket.io-client';

const socket = io('http://localhost:5000');

const Chat = () => {
    const [messages, setMessages] = useState([]);
    const [input, setInput] = useState('');
    const [editingId, setEditingId] = useState(null);
    const [onlineUsers, setOnlineUsers] = useState([]);
    const [typingUser, setTypingUser] = useState(null);
    const [isLocalTyping, setIsLocalTyping] = useState(false);
    
    const chatEndRef = useRef(null);
    const typingTimeoutRef = useRef(null);
    const userInfo = JSON.parse(localStorage.getItem('userInfo')) || { permissions: [], username: "", role: "guest" };

    const getLevel = (role) => ({ admin: 3, moderator: 2, user: 1, guest: 0 }[role?.toLowerCase()] || 0);
    const myLevel = getLevel(userInfo.role);

    useEffect(() => {
        socket.emit('userOnline', userInfo.username);
        socket.on('loadMessages', (msgs) => setMessages(msgs));
        socket.on('message', (msg) => setMessages((prev) => [...prev, msg]));
        socket.on('updateOnlineStatus', (users) => setOnlineUsers(users));
        socket.on('typing', (user) => setTypingUser(user));
        socket.on('stop typing', () => setTypingUser(null));
        socket.on('reactionUpdated', ({ messageId, reactions }) => {
            setMessages(prev => prev.map(m => m._id === messageId ? { ...m, reactions } : m));
        });
        socket.on('messageDeleted', (id) => setMessages(prev => prev.filter(m => m._id !== id)));
        socket.on('messageEdited', ({ id, newText }) => {
            setMessages(prev => prev.map(m => m._id === id ? { ...m, text: newText, isEdited: true } : m));
        });
        socket.on('userBanned', (user) => {
            if(userInfo.username === user) { alert("Banned!"); localStorage.clear(); window.location.href = '/'; }
        });
        return () => socket.removeAllListeners();
    }, [userInfo.username]);

    useEffect(() => chatEndRef.current?.scrollIntoView({ behavior: 'smooth' }), [messages, typingUser]);

    const handleSend = (e) => {
        e.preventDefault();
        if (!input.trim()) return;
        socket.emit('stop typing');
        if (editingId) {
            socket.emit('editMessage', { id: editingId, newText: input, requester: userInfo.username });
            setEditingId(null);
        } else {
            socket.emit('chatMessage', { user: userInfo.username, text: input });
        }
        setInput('');
    };

    return (
        <div style={styles.container}>
            <style>{`
                @keyframes bounce { 0%, 80%, 100% { transform: translateY(0); } 40% { transform: translateY(-8px); } }
                .dot { height: 6px; width: 6px; background: #999; border-radius: 50%; display: inline-block; animation: bounce 1.3s infinite; margin-right: 2px; }
                .dot:nth-child(2) { animation-delay: 0.2s; } .dot:nth-child(3) { animation-delay: 0.4s; }
            `}</style>

            <div style={styles.header}>
                <span><b>{userInfo.role?.toUpperCase()}</b>: {userInfo.username} ({onlineUsers.length} online)</span>
                <button onClick={() => {localStorage.clear(); window.location.href='/';}} style={styles.logout}>Logout</button>
            </div>

            <div style={styles.chatWindow}>
                {messages.map((m) => {
                    const isOwner = m.user === userInfo.username;
                    const targetLevel = getLevel(m.role);
                    const canModerate = myLevel > targetLevel;

                    return (
                        <div key={m._id} style={styles.msgBox}>
                            <div style={styles.msgHeader}>
                                <span style={{color: onlineUsers.includes(m.user) ? '#4CAF50' : '#ccc'}}>●</span>
                                <b>{m.user}</b> <small>{new Date(m.timestamp).toLocaleTimeString()}</small>
                                <div style={{marginLeft:'auto'}}>
                                    {/* Reactions available to anyone who can send messages */}
                                    {userInfo.permissions.includes('send_message') && ['👍','❤️','😂'].map(emoji => (
                                        <button key={emoji} style={styles.reactBtn} onClick={() => socket.emit('addReaction', {messageId: m._id, emoji, username: userInfo.username})}>{emoji}</button>
                                    ))}
                                    
                                    {/* Hierarchy-based Ban */}
                                    {canModerate && userInfo.permissions.includes('ban_user') && !isOwner && 
                                        <button onClick={() => socket.emit('banUser', {target: m.user, requester: userInfo.username})}>🔨</button>}
                                    
                                    {/* Strict Edit: Own message OR Admin/Mod higher than target */}
                                    {(isOwner || (canModerate && userInfo.permissions.includes('edit_message'))) && 
                                        <button onClick={() => {setEditingId(m._id); setInput(m.text);}}>✏️</button>}
                                    
                                    {/* Strict Delete: Own message OR Admin/Mod higher than target */}
                                    {(isOwner || (canModerate && userInfo.permissions.includes('delete_message'))) && 
                                        <button onClick={() => socket.emit('deleteMessage', {id: m._id, requester: userInfo.username})}>🗑️</button>}
                                </div>
                            </div>
                            {m.fileUrl ? <img src={m.fileUrl} style={styles.img} alt="msg" onClick={() => window.open(m.fileUrl)}/> : <p>{m.text}</p>}
                            {m.reactions?.length > 0 && <div style={styles.reactionContainer}>{m.reactions.map((r,i) => <span key={i}>{r.emoji}</span>)}</div>}
                        </div>
                    );
                })}
                {typingUser && <div style={{padding: '10px'}}><small>{typingUser} is typing </small><span className="dot"></span><span className="dot"></span><span className="dot"></span></div>}
                <div ref={chatEndRef} />
            </div>

            {userInfo.permissions.includes('send_message') ? (
                <form onSubmit={handleSend} style={styles.inputArea}>
                    <input style={styles.input} value={input} onChange={(e) => {
                        setInput(e.target.value);
                        if(!isLocalTyping) { setIsLocalTyping(true); socket.emit('typing', userInfo.username); }
                        clearTimeout(typingTimeoutRef.current);
                        typingTimeoutRef.current = setTimeout(() => { socket.emit('stop typing'); setIsLocalTyping(false); }, 2000);
                    }} placeholder="Type..." />
                    <button type="submit" style={styles.btn}>Send</button>
                </form>
            ) : <div style={styles.readOnly}>Read Only Mode</div>}
        </div>
    );
};

const styles = {
    container: { height: '100vh', display: 'flex', flexDirection: 'column', backgroundColor: '#e5ddd5' },
    header: { padding: '15px', background: '#075e54', color: 'white', display: 'flex', justifyContent: 'space-between' },
    chatWindow: { flex: 1, overflowY: 'auto', padding: '20px' },
    msgBox: { background: 'white', padding: '10px', borderRadius: '8px', marginBottom: '10px', maxWidth: '80%', boxShadow: '0 1px 1px rgba(0,0,0,0.1)' },
    msgHeader: { display: 'flex', gap: '8px', alignItems: 'center', borderBottom: '1px solid #f2f2f2' },
    reactBtn: { border: 'none', background: 'none', cursor: 'pointer', fontSize: '14px' },
    reactionContainer: { background: '#f0f0f0', borderRadius: '10px', padding: '2px 5px', width: 'fit-content', marginTop: '5px' },
    inputArea: { display: 'flex', padding: '15px', background: '#f0f0f0', alignItems: 'center' },
    input: { flex: 1, padding: '12px', borderRadius: '25px', border: 'none' },
    btn: { background: '#128c7e', color: 'white', border: 'none', padding: '10px 20px', borderRadius: '25px', marginLeft: '10px', cursor: 'pointer' },
    img: { maxWidth: '100%', borderRadius: '5px', marginTop: '5px' },
    logout: { background: '#d33', color: 'white', border: 'none', padding: '5px 10px', borderRadius: '4px', cursor: 'pointer' },
    readOnly: { padding: '15px', textAlign: 'center', color: '#666' }
};

export default Chat;