const express = require('express');
const app = express();
const http = require('http');
const server = http.createServer(app);
const { Server } = require("socket.io");
const io = new Server(server, { maxHttpBufferSize: 16 * 1024 });

const gameVersion = 0.17;
let emitCount = 0;
let utcTime = (new Date()).getTime() / 1000;

const players = new Map();
let serverPlayerData = [];
let lastPlayerDataEmit = utcTime;
let gameObjects = [];

app.get('/', (req, res) => {
    res.sendFile(__dirname + '/public/index.html');
});

app.use(express.static('public'));

function readPlayer(msg) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return;

    const { x, y, dir, playerNum, lives, crouching, inPain, weaponHeld, name,
        killCount, deathCount, team, isACactus, licks = 0 } = msg;
    if (![x, y, dir].every(Number.isFinite)) return;
    if (![playerNum, lives, killCount, deathCount, licks].every(Number.isSafeInteger)) return;
    if (playerNum < 10000 || playerNum > 99999 || lives < 1 || lives > 3) return;
    if (![0, 1].includes(team) || ![1, 2].includes(weaponHeld)) return;
    if (typeof name !== 'string' || typeof crouching !== 'boolean' ||
        typeof inPain !== 'boolean' || typeof isACactus !== 'boolean') return;

    // Only forward fields used by the game. Clients add their own rendering data.
    return {
        x, y, dir, playerNum, lives, crouching, inPain, weaponHeld,
        name: name.length > 100 ? 'Michael Frederick Krol' : name,
        killCount, deathCount, team, isACactus, licks,
        lastUploadTime: Date.now() / 1000
    };
}

io.on('connection', (socket) => {
    let playerNum;

    socket.on('playerData', (msg) => {
        const player = readPlayer(msg);
        if (!player) return;

        // A connection owns one player and cannot replace another active player.
        if (playerNum !== undefined && playerNum !== player.playerNum) return;
        const current = players.get(player.playerNum);
        if (current && current.socketId !== socket.id) return;

        // Only a server-observed pickup grants possession, until scoring or leaving.
        player.isACactus = current?.player.isACactus ?? false;
        if (player.isACactus && player.team !== current.player.team) return;
        playerNum = player.playerNum;
        players.set(playerNum, { socketId: socket.id, player });
    });

    socket.on('disconnect', () => {
        if (players.get(playerNum)?.socketId === socket.id) removePlayer(playerNum);
    });

    socket.on('playerShot', (target) => {
        if (players.get(playerNum)?.socketId === socket.id && players.has(target)) {
            io.emit('playerShot', target);
        }
    });

    socket.on('requestTeamAssign', () => {
        const counts = [0, 0];
        for (const { player } of players.values()) counts[player.team]++;
        socket.emit('teamAssign', counts[0] <= counts[1] ? 0 : 1);
    });
});

function removePlayer(playerNum) {
    const { player } = players.get(playerNum);
    players.delete(playerNum);
    if (player.isACactus) {
        if (player.team === 0) team1CactusTaken = false;
        else team2CactusTaken = false;
        io.emit('pointGiven', -1);
    }
}

function serverLoop() {
    utcTime = Date.now() / 1000;
    serverPlayerData = [];
    for (const { player } of players.values()) {
        if (player.lastUploadTime + 5 < utcTime) removePlayer(player.playerNum);
        else serverPlayerData.push(player);
    }
    updateGameObjects();
    emitServerUpdate();
}

server.on('listening', () => {
    const loop = setInterval(serverLoop, 50);
    server.once('close', () => clearInterval(loop));
});

let garage1Height = 0;
let garage2Height = 0;
function updateGameObjects(){
    gameObjects = [];
    updateGarages();
    doCactusStuff();
}

let team1CactusTaken = false;
let team2CactusTaken = false;
function doCactusStuff(){
    let cactus1 = {'x':175,'y':585,'dir':1.95,'type':'cactus'};
    let cactus2 = {'x':2175,'y':585,'dir':1,'type':'cactus'};

if(!team1CactusTaken)
    gameObjects.push(cactus1)

if(!team2CactusTaken)
    gameObjects.push(cactus2)

    let playerTouching1 = playerWithinPoint(175,585,30);
    if(!team1CactusTaken && playerTouching1>=0 && serverPlayerData[playerTouching1]['team']==0){ //red cactus
        team1CactusTaken = true;
        serverPlayerData[playerTouching1].isACactus = true;
        let stolenInfo = {'team':1,'player':serverPlayerData[playerTouching1]};
        io.emit('cactusTaken',stolenInfo);
    }

    let playerTouching2 = playerWithinPoint(2175,585,30);
    if(!team2CactusTaken && playerTouching2>=0 && serverPlayerData[playerTouching2]['team']==1){ //blue cactus
        team2CactusTaken = true;
        serverPlayerData[playerTouching2].isACactus = true;
        let stolenInfo = {'team':0,'player':serverPlayerData[playerTouching2]};
        io.emit('cactusTaken',stolenInfo);
    }

    for (const player of serverPlayerData) {
        if (!player.isACactus) continue;
        if (player.team === 1 && player.x < 700) {
            team2CactusTaken = false;
        } else if (player.team === 0 && player.x > 1650) {
            team1CactusTaken = false;
        } else {
            continue;
        }

        player.isACactus = false;
        io.emit('pointGiven', player.team);
    }
}

function updateGarages(){
    //  let wH = (Math.sin(utcTime*1.5)+1);
    if(playerWithinPoint(372,642,50)>-1){
        if(garage1Height<1.8)
            garage1Height+=0.2;
    }else{
        if(garage1Height>0.2)
            garage1Height-=0.2;
    }

    if(playerWithinPoint(1970,642,50)>-1){
        if(garage2Height<1.8)
            garage2Height+=0.2;
    }else{
        if(garage2Height>0.2)
            garage2Height-=0.2;
    }


    let garage1 = new Wall(332,638,413,647,1,garage1Height,'rgba(32,164,168,0.7)','#c7c7c7');
    let garage2 = new Wall(2010,638,1929,647,1,garage2Height,'rgba(32,164,168,0.7)','#c7c7c7');

    gameObjects.push(garage1,garage2);
}

function playerWithinPoint(x,y,dist){
    for(let i = 0; i<serverPlayerData.length; i++){
        if(serverPlayerData[i]==null) continue;
        if(Math.sqrt(Math.pow(serverPlayerData[i]['x']-x,2) + Math.pow(serverPlayerData[i]['y']-y,2))<dist){
            return i;
        }
    }
    return -1;
}

function emitServerUpdate(){

    //let theX = Math.sin(utcTime)*100;
    //let funnyWall = new Wall(theX,0,theX,100,1,0);
   // let gameObjects = [];
    let cactiTaken = [team1CactusTaken,team2CactusTaken];
    let gameState = {'playerData':serverPlayerData,'serverVersion':gameVersion,'serverObjects':gameObjects,'cactusTaken':cactiTaken};

    io.emit('gameStateUpdate', gameState);

    lastPlayerDataEmit = utcTime;
    emitCount++;
}


if (require.main === module) {
    server.listen(3000, () => {
        console.log('listening on *:3000');
    });
}

module.exports = io;

class Wall{
    constructor(x1,y1,x2,y2,height,z,color,outlineColor,priority) {
        this.color = "#ffffff";
        this.outlineColor = "#737373";
        this.z = 0;
        this.height = 1;
        this.priority = false;

        this.type = 'wall';
        this.x1 = x1;
        this.x2 = x2;
        this.y1 = y1;
        this.y2 = y2;
        if(color!=null)this.color = color;
        if(outlineColor!=null)this.outlineColor = outlineColor;
        if(height!=null)this.height = height;
        if(z!=null)this.z = z;
        if(priority!=null)this.priority = priority;
    }
}