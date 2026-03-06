const mysql = require('mysql2/promise'); // 启用 promise 版本，支持 async/await

// 数据库配置（根据你的 MySQL 环境修改）
const DB_CONFIG = {
  host: 'localhost',
  user: 'root',         
  password: '642243',
  database: 'hotel_room_temp',
  port: 3306 // 默认端口，若修改过请对应调整
};

/**
 * 创建数据库连接（复用连接，避免频繁创建/销毁）
 */
async function getDbConnection() {
  try {
    const connection = await mysql.createConnection(DB_CONFIG);
    return connection;
  } catch (error) {
    console.error('数据库连接失败：', error.message);
    throw error; // 抛出错误，让调用方处理
  }
}

/**
 * 临时存储房间信息到数据库（存在则更新，不存在则插入）
 * @param {string} roomNumber - 房间号
 * @param {string} roomType - 房间类型（单人间/双人间等）
 * @param {string} status - 房间状态（空闲/占用）
 * @returns {boolean} 是否存储成功
 */
async function saveRoomToDb(roomNumber, roomType, status) {
  let connection;
  try {
    connection = await getDbConnection();
    
    // 先查询房间是否存在
    const [checkResult] = await connection.execute(
      'SELECT room_id FROM temp_rooms WHERE room_number = ?',
      [roomNumber]
    );

    if (checkResult.length > 0) {
      // 房间已存在，执行更新
      await connection.execute(
        `UPDATE temp_rooms 
         SET room_type = ?, status = ?, create_time = CURRENT_TIMESTAMP 
         WHERE room_number = ?`,
        [roomType, status, roomNumber]
      );
    } else {
      // 房间不存在，执行插入
      await connection.execute(
        'INSERT INTO temp_rooms (room_number, room_type, status) VALUES (?, ?, ?)',
        [roomNumber, roomType, status]
      );
    }

    await connection.commit(); // 提交事务
    console.log(`房间 ${roomNumber} 已成功存储到数据库！`);
    return true;
  } catch (error) {
    console.error(`存储房间失败：${roomNumber}`, error.message);
    return false;
  } finally {
    // 关闭连接，避免内存泄漏
    if (connection) {
      await connection.end();
    }
  }
}

/**
 * 从数据库读取指定房间信息
 * @param {string} roomNumber - 房间号
 * @returns {object|null} 房间信息（null 表示不存在）
 */
async function getRoomFromDb(roomNumber) {
  let connection;
  try {
    connection = await getDbConnection();
    const [rows] = await connection.execute(
      'SELECT * FROM temp_rooms WHERE room_number = ?',
      [roomNumber]
    );
    // 返回第一条结果（房间号唯一）
    return rows.length > 0 ? rows[0] : null;
  } catch (error) {
    console.error(`读取房间失败：${roomNumber}`, error.message);
    return null;
  } finally {
    if (connection) {
      await connection.end();
    }
  }
}

/**
 * 清理过期的临时房间数据（默认清理24小时前的数据）
 * @param {number} hours - 过期时长（小时）
 * @returns {boolean} 是否清理成功
 */
async function clearExpiredRooms(hours = 24) {
  let connection;
  try {
    connection = await getDbConnection();
    const [result] = await connection.execute(
      `DELETE FROM temp_rooms 
       WHERE create_time < DATE_SUB(NOW(), INTERVAL ? HOUR)`,
      [hours]
    );
    await connection.commit();
    console.log(`已清理 ${result.affectedRows} 条过期房间数据`);
    return true;
  } catch (error) {
    console.error('清理过期房间失败：', error.message);
    return false;
  } finally {
    if (connection) {
      await connection.end();
    }
  }
}

// db/mysql.js 新增以下函数（补充到原有代码后）
const { v4: uuidv4 } = require('uuid'); // 需安装：npm install uuid

/**
 * 创建/更新用户（用户ID用Socket ID或UUID，保证唯一）
 * @param {string} userId - 唯一用户ID（推荐用Socket ID）
 * @param {string} nickname - 用户昵称
 */
async function saveUser(userId, nickname) {
  let connection;
  try {
    connection = await getDbConnection();
    // 存在则更新昵称，不存在则插入
    await connection.execute(
      `INSERT INTO users (user_id, nickname) 
       VALUES (?, ?) 
       ON DUPLICATE KEY UPDATE nickname = ?`,
      [userId, nickname, nickname]
    );
    await connection.commit();
    return true;
  } catch (error) {
    console.error('保存用户失败：', error.message);
    return false;
  } finally {
    if (connection) await connection.end();
  }
}

/**
 * 记录用户加入房间
 * @param {string} roomId - 房间ID
 * @param {string} userId - 用户ID
 */
async function saveRoomUser(roomId, userId) {
  let connection;
  try {
    connection = await getDbConnection();
    await connection.execute(
      `INSERT IGNORE INTO room_user_relation (room_id, user_id) 
       VALUES (?, ?)`,
      [roomId, userId]
    );
    await connection.commit();
    return true;
  } catch (error) {
    console.error('记录房间用户失败：', error.message);
    return false;
  } finally {
    if (connection) await connection.end();
  }
}

/**
 * 保存聊天消息到数据库（可选）
 * @param {string} roomId - 房间ID
 * @param {string} userId - 用户ID
 * @param {string} nickname - 用户昵称
 * @param {string} message - 消息内容
 */
async function saveChatMessage(roomId, userId, nickname, message) {
  let connection;
  try {
    connection = await getDbConnection();
    await connection.execute(
      `INSERT INTO chat_messages (room_id, user_id, nickname, message) 
       VALUES (?, ?, ?, ?)`,
      [roomId, userId, nickname, message]
    );
    await connection.commit();
    return true;
  } catch (error) {
    console.error('保存聊天消息失败：', error.message);
    return false;
  } finally {
    if (connection) await connection.end();
  }
}

// 导出新增函数
module.exports = {
  // 原有函数
  saveRoomToDb,
  getRoomFromDb,
  clearExpiredRooms,
  saveUser,
  saveRoomUser,
  saveChatMessage
};