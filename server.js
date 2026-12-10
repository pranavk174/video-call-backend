// =============================================================
//  Video Call - Signaling Server (Express + Socket.io)
// =============================================================
//  Yeh server video/audio ko handle NAHI karta.
//  Video/audio seedha dono browsers ke beech (peer-to-peer) WebRTC se jaata hai.
//  Server ka kaam sirf "signaling" hai, matlab dono users ke beech
//  offer, answer aur ICE candidates pahunchana, taaki woh ek doosre se connect ho sakein.
// =============================================================

const express = require("express");
const http = require("http");
const cors = require("cors");
const { Server } = require("socket.io");

// .env file se settings padho (PORT, CLIENT_URL). File na ho toh koi baat nahi.
try {
  process.loadEnvFile();
} catch {
  console.log("ℹ️  .env file nahi mili, default settings use ho rahi hain");
}

const PORT = process.env.PORT || 3002;

// Frontend ke URL(s). Sirf inhi URLs ko server se baat karne ki permission hai.
// .env me comma laga ke ek se zyada URL de sakte ho, jaise:
// CLIENT_URL=http://localhost:3001,https://xyz-3001.inc1.devtunnels.ms
const CLIENT_URLS = (process.env.CLIENT_URL || "http://localhost:3001")
  .split(",")
  .map((url) => url.trim());

const app = express();
app.use(cors({ origin: CLIENT_URLS }));

// Simple route, yeh check karne ke liye ki server chal raha hai
app.get("/", (req, res) => {
  res.send("Video call signaling server chal raha hai ✅");
});

const server = http.createServer(app);

const io = new Server(server, {
  cors: { origin: CLIENT_URLS },
});

// Ek room me maximum kitne log (1-to-1 call ke liye 2)
const MAX_USERS_IN_ROOM = 2;

// Har room ka creator (host) kaun hai, yeh yaad rakhte hain.
// key = roomId, value = creator ka userId
// Isse reconnect pe bhi pata rehta hai ki creator kaun tha.
const roomCreators = new Map();

io.on("connection", (socket) => {
  console.log("🔌 User connect hua:", socket.id);

  // ---------------------------------------------------------
  // 1) User kisi room me join karna chahta hai
  // ---------------------------------------------------------
  socket.on("join-room", ({ roomId, userId, name }) => {
    const room = io.sockets.adapter.rooms.get(roomId); // room me kaun kaun hai (socket ids ka Set)

    // RECONNECT FIX:
    // Jab kisi ka internet jaata hai aur wapas aata hai, toh use naya socket id milta hai.
    // Ho sakta hai server ko abhi tak pata hi na ho ki purana socket mar chuka hai.
    // Isliye agar isi userId ka koi purana socket room me pada hai, toh use hata dete hain.
    if (room) {
      for (const id of room) {
        const oldSocket = io.sockets.sockets.get(id);
        if (oldSocket && oldSocket.data.userId === userId) {
          console.log("♻️  Purana socket hataya (reconnect):", id);
          oldSocket.leave(roomId);
          oldSocket.disconnect(true);
        }
      }
    }

    const usersInRoom = room ? room.size : 0;
    if (usersInRoom >= MAX_USERS_IN_ROOM) {
      socket.emit("room-full");
      return;
    }

    // CREATOR (HOST) kaun hai?
    // Agar is room ka koi creator abhi tak set nahi hua, toh ye user creator ban jaata hai.
    // (Pehla user jo room banata/join karta hai.) Reconnect pe wahi userId creator rehta hai.
    if (!roomCreators.has(roomId)) {
      roomCreators.set(roomId, userId);
    }
    const isCreator = roomCreators.get(roomId) === userId;

    // Socket par user ki info save kar lo
    socket.data.roomId = roomId;
    socket.data.userId = userId;
    socket.data.name = name;
    socket.data.isCreator = isCreator;

    socket.join(roomId);
    console.log(
      `🚪 ${name} (${socket.id}) ne room "${roomId}" join kiya ${isCreator ? "[CREATOR 👑]" : "[JOINER]"}`,
    );

    // Join karne wale ko uska role bata do (creator hai ya nahi)
    socket.emit("joined", { roomId, isCreator });

    // Room me jo pehle se baitha hai use batao ki naya user aaya hai.
    // Pehle wala user hi call (offer) start karega.
    socket.to(roomId).emit("user-joined", { socketId: socket.id, name });
  });

  // ---------------------------------------------------------
  // 2) WebRTC signaling messages ko aage forward karna
  //    "to" = jisko bhejna hai uska socket id
  // ---------------------------------------------------------
  socket.on("offer", ({ to, offer, iceRestart }) => {
    io.to(to).emit("offer", {
      from: socket.id,
      name: socket.data.name,
      offer,
      iceRestart,
    });
  });

  socket.on("answer", ({ to, answer }) => {
    io.to(to).emit("answer", { from: socket.id, answer });
  });

  socket.on("ice-candidate", ({ to, candidate }) => {
    io.to(to).emit("ice-candidate", { from: socket.id, candidate });
  });

  // ---------------------------------------------------------
  // 3) Mute / camera off ki info dusre user ko bhejna
  // ---------------------------------------------------------
  socket.on("media-state", ({ micOn, camOn }) => {
    const roomId = socket.data.roomId;
    if (!roomId) return;
    socket.to(roomId).emit("media-state", { micOn, camOn });
  });

  // ---------------------------------------------------------
  // 4) User chala gaya (tab band, end call, ya internet gaya)
  // ---------------------------------------------------------
  socket.on("disconnect", () => {
    const roomId = socket.data.roomId;
    console.log("❌ User disconnect hua:", socket.id);
    if (roomId) {
      socket.to(roomId).emit("user-left", { socketId: socket.id });

      // NOTE: creator record ko delete NAHI karte.
      // Creator hamesha wahi rehta hai, chahe wo chala jaaye aur dobara aaye,
      // refresh kare ya reconnect ho. Room khaali hone par bhi record bacha rehta hai,
      // taaki joiner galti se creator na ban jaaye.
    }
  });
});

server.listen(PORT, () => {
  console.log(`🚀 Signaling server chal raha hai: http://localhost:${PORT}`);
  console.log("✅ Allowed frontend URLs:", CLIENT_URLS.join(", "));
});
