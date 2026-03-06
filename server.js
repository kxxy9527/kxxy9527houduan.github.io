// server.js 最终完整版（含数据库操作+user_id修复localNickname问题）
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');

// ===================== 关键：导入数据库操作函数 =====================
const { saveUser, saveRoomUser, saveChatMessage } = require('./mysql.js');

const app = express();
const server = http.createServer(app);

// Socket.io 跨域配置
const io = new socketIo.Server(server, {
  cors: {
    origin: "*", // 开发环境允许所有来源，生产环境需指定前端域名
    methods: ["GET", "POST"],
    credentials: true
  }
});

// 全局房间存储（所有连接共享）
const rooms = {};
// 闲置超时时间：5分钟（300000毫秒）
const IDLE_TIMEOUT = 5 * 60 * 1000;

// ---------------------- 闲置房间自动删除函数 ----------------------
function startIdleTimer(roomId) {
  // 先清空原有计时器（避免重复计时）
  if (rooms[roomId]?.idleTimer) {
    clearTimeout(rooms[roomId].idleTimer);
  }
  // 启动5分钟后删除的计时器
  rooms[roomId].idleTimer = setTimeout(() => {
    // 再次检查：房间仍无用户才删除
    if (rooms[roomId] && rooms[roomId].users.length === 0) {
      delete rooms[roomId];
      console.log(`房间${roomId}因闲置5分钟自动删除`);
    }
  }, IDLE_TIMEOUT);
}

// 监听客户端的WebSocket连接事件
io.on('connection', (socket) => {
  console.log('客户端已连接：', socket.id);
  let currentRoomId = null; // 记录当前连接的房间ID（每个socket独立）
  const userId = socket.id; // 核心：用Socket ID作为唯一用户ID（避免昵称冲突）

  // 存储当前 socket 的昵称（关键修复）
  socket.nickname = '';

  // 单独处理设置昵称的事件
  socket.on('setNickname', (nickname) => {
    socket.nickname = nickname; // 只存在当前 socket 上，绝对不会被覆盖
  });

  // ---------------------- 1. 发送聊天消息（核心修改：加user_id+数据库存储） ----------------------
  socket.on('sendChatMessage', async (data) => {
    const { roomId, content } = data;
    // 1. 保存用户信息到数据库（确保user_id和昵称关联）
    await saveUser(userId, socket.nickname);
    // 2. 保存消息到数据库（可选，用于历史消息查询）
    await saveChatMessage(roomId, userId, socket.nickname, content);
    // 3. 广播消息：携带user_id（唯一标识）+ nickname（仅显示）
    io.to(roomId).emit('receiveMessage', {
      user_id: socket.id,       // 新增：唯一用户ID（前端用这个判断isSelf）
      nickname: socket.nickname,    // 昵称仅用于显示，不参与判断
      message: content,      // 修复：原错误赋值为nickname: content
      time: new Date().toLocaleTimeString()
    });
  });

  // ---------------------- 2. 创建房间功能（新增数据库存储） ----------------------
  socket.on('createRoom', async (nickname) => {
    // 生成6位房间ID（避免过长）
    const roomId = Math.floor(100000 + Math.random() * 900000).toString();
    // 初始化房间数据（加入user_id字段）
    rooms[roomId] = {
      users: [{ id: socket.id, nickname, user_id: userId }], // 新增user_id
      canvasData: [], // 初始画布
      idleTimer: null // 初始化闲置计时器
    };
    socket.join(roomId);
    currentRoomId = roomId; // 记录当前房间ID
    // 保存用户+房间关联到数据库
    await saveUser(userId, nickname);
    await saveRoomUser(roomId, userId);
    // 通知客户端创建成功
    socket.emit('roomCreated', { roomId });
    // 广播用户列表（创建者能看到自己）
    io.to(roomId).emit('userListUpdate', rooms[roomId].users);
    console.log(`房间${roomId}创建成功，创建者：${nickname}（用户ID：${userId}）`);
  });

  // ---------------------- 3. 加入房间功能（新增数据库存储） ----------------------
  socket.on('joinRoom', async ({ roomId, nickname }) => {
    console.log('=== 加入房间请求 ===');
    console.log('客户端请求的roomId：', roomId);
    console.log('服务器当前所有房间：', Object.keys(rooms));
    console.log('请求的ID是否存在：', !!rooms[roomId]);

      // 【核心修复】判断当前Socket是否已在房间的用户列表中
  if (rooms[roomId]) {
    const isAlreadyInRoom = rooms[roomId].users.some(user => user.id === socket.id);
    if (isAlreadyInRoom) {
      console.log(`用户${nickname}（Socket ID: ${socket.id}）已在房间${roomId}内，拒绝重复加入`);
      return; // 直接返回，不执行后续逻辑
    }
  }

    // 校验房间是否存在
    if (!rooms[roomId]) {
      socket.emit('joinRoomError', '房间不存在');
      return;
    }

      const isInRoom = Array.from(socket.rooms).includes(roomId);
  if (isInRoom) {
    console.log(`用户${nickname}已在房间${roomId}内，无需重复加入`);
    return;
  }

    // 离开旧房间（仅当旧房间≠新房间时）
    if (currentRoomId && currentRoomId !== roomId) {
      socket.leave(currentRoomId);
      // 清理旧房间的用户数据（仅移除当前Socket）
      if (rooms[currentRoomId]) {
        rooms[currentRoomId].users = rooms[currentRoomId].users.filter(
          user => user.id !== socket.id
        );
        io.to(currentRoomId).emit('userListUpdate', rooms[currentRoomId].users);
        // 旧房间无用户时启动闲置计时器
        if (rooms[currentRoomId].users.length === 0) {
          startIdleTimer(currentRoomId);
        }
      }
    }

    // 移除当前Socket在新房间的旧记录（如果有）
    rooms[roomId].users = rooms[roomId].users.filter(user => user.id !== socket.id);
    // 加入新房间（允许昵称重复，仅保证Socket ID唯一）
    rooms[roomId].users.push({ id: socket.id, nickname, user_id: userId }); // 新增user_id
    socket.join(roomId);
    currentRoomId = roomId;

    // 保存用户+房间关联到数据库
    await saveUser(userId, nickname);
    await saveRoomUser(roomId, userId);

    // 通知客户端+同步画布+广播用户列表
    socket.emit('joinRoomSuccess');
    socket.emit('syncCanvas', rooms[roomId].canvasData);
    io.to(roomId).emit('userListUpdate', rooms[roomId].users);
    console.log(`用户${nickname}加入房间${roomId}，当前在线：${rooms[roomId].users.length}`);
  });

  // ---------------------- 4. 绘画同步 ----------------------
  socket.on('draw', (data) => {
    if (rooms[data.roomId]) {
      rooms[data.roomId].canvasData.push(data.data);
      socket.to(data.roomId).emit('receiveDraw', data.data);
    }
  });

  // ---------------------- 5. 清屏同步 ----------------------
  socket.on('clearAll', ({ roomId }) => {
    if (rooms[roomId]) {
      rooms[roomId].canvasData = [];
      io.to(roomId).emit('clearCanvas');
    }
  });

  // ---------------------- 6. 断开连接（统一修复版） ----------------------
  socket.on('disconnect', () => {
    if (currentRoomId && rooms[currentRoomId]) {
      // 仅移除当前Socket对应的用户
      rooms[currentRoomId].users = rooms[currentRoomId].users.filter(
        user => user.id !== socket.id
      );
      // 广播更新后的用户列表（在线人数实时变化）
      io.to(currentRoomId).emit('userListUpdate', rooms[currentRoomId].users);
      // 房间无用户时启动闲置计时器（避免立即删除）
      if (rooms[currentRoomId].users.length === 0) {
        startIdleTimer(currentRoomId);
        console.log(`房间${currentRoomId}无在线用户，启动5分钟闲置删除计时器`);
      }
    }
    console.log('客户端断开连接：', socket.id);
  });
});

// 启动服务器
const PORT = 3000;
server.listen(PORT, () => {
  console.log(`✅ 服务器已启动：http://localhost:${PORT}`);
});