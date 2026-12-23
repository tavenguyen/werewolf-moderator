import EventEmitter from 'node:events';
import type { Server as SocketIOServer, Socket as ServerSocket } from 'socket.io';

export class MockClientSocket extends EventEmitter {
  public id: string;
  public connected = true;
  private serverSocket: MockServerSocket;

  constructor(id: string, serverSocket: MockServerSocket) {
    super();
    this.id = id;
    this.serverSocket = serverSocket;
  }

  public emit(event: string, ...args: unknown[]): boolean {
    if (!this.connected) return false;
    // Chuyển tới server socket
    setImmediate(() => {
      this.serverSocket.trigger(event, ...args);
    });
    return true;
  }

  public emitFromServer(event: string, ...args: unknown[]): void {
    if (!this.connected) return;
    super.emit(event, ...args);
  }

  public disconnect(): this {
    if (this.connected) {
      this.connected = false;
      this.serverSocket.disconnectFromServer();
      this.serverSocket.trigger('disconnect');
      super.emit('disconnect');
    }
    return this;
  }
}

export class MockServerSocket extends EventEmitter {
  public id: string;
  public rooms = new Set<string>();
  private clientSocket!: MockClientSocket;
  private server: MockSocketIOServer;

  constructor(id: string, server: MockSocketIOServer) {
    super();
    this.id = id;
    this.server = server;
  }

  public setClient(client: MockClientSocket): void {
    this.clientSocket = client;
  }

  public join(room: string): void {
    this.rooms.add(room);
    this.server.addSocketToRoom(room, this);
  }

  public leave(room: string): void {
    this.rooms.delete(room);
    this.server.removeSocketFromRoom(room, this);
  }

  public disconnectFromServer(): void {
    this.server.sockets.delete(this.id);
  }

  public emit(event: string, ...args: unknown[]): boolean {
    if (!this.clientSocket.connected) return false;
    setImmediate(() => {
      if (this.clientSocket.connected) {
        this.clientSocket.emitFromServer(event, ...args);
      }
    });
    return true;
  }

  public trigger(event: string, ...args: unknown[]): void {
    this.emitLocal(event, ...args);
  }

  public emitLocal(event: string, ...args: unknown[]): void {
    const listeners = this.rawListeners(event);
    for (const fn of listeners) {
      fn(...args);
    }
  }
}

export class MockSocketIOServer extends EventEmitter {
  public sockets = new Map<string, MockServerSocket>();
  public rooms = new Map<string, Set<MockServerSocket>>();
  private socketCount = 0;

  public createClientSocket(): MockClientSocket {
    this.socketCount++;
    const id = `mock_sock_${this.socketCount}`;
    const serverSock = new MockServerSocket(id, this);
    const clientSock = new MockClientSocket(id, serverSock);
    serverSock.setClient(clientSock);

    this.sockets.set(id, serverSock);
    // Real Socket.IO automatically joins each socket to a private room named by its socket.id
    this.addSocketToRoom(id, serverSock);

    // Kích hoạt event connection
    this.emit('connection', serverSock);

    return clientSock;
  }

  public addSocketToRoom(room: string, socket: MockServerSocket): void {
    let set = this.rooms.get(room);
    if (!set) {
      set = new Set();
      this.rooms.set(room, set);
    }
    set.add(socket);
  }

  public removeSocketFromRoom(room: string, socket: MockServerSocket): void {
    const set = this.rooms.get(room);
    if (set) {
      set.delete(socket);
      if (set.size === 0) {
        this.rooms.delete(room);
      }
    }
  }

  public override emit(event: string | symbol, ...args: unknown[]): boolean {
    if (event === 'connection') {
      return super.emit(event, ...args);
    }
    if (typeof event === 'string') {
      for (const sock of this.sockets.values()) {
        sock.emit(event, ...args);
      }
      return true;
    }
    return super.emit(event, ...args);
  }

  public to(room: string) {
    return {
      emit: (event: string, ...args: unknown[]) => {
        const set = this.rooms.get(room);
        if (set) {
          for (const sock of set) {
            sock.emit(event, ...args);
          }
        }
      },
    };
  }

  public in(room: string) {
    return {
      emit: (event: string, ...args: unknown[]) => {
        this.to(room).emit(event, ...args);
      },
      socketsLeave: (targetRoom: string) => {
        const set = this.rooms.get(room);
        if (set) {
          for (const sock of Array.from(set)) {
            sock.leave(targetRoom);
          }
        }
      },
    };
  }

  public close(cb?: (err?: Error) => void): void {
    this.sockets.clear();
    this.rooms.clear();
    if (cb) cb();
  }
}

/**
 * Helper bọc Mock server thành Socket.io Server thực để truyền vào SocketGateway.
 */
export function createMockIoServer(): MockSocketIOServer {
  return new MockSocketIOServer();
}
