# Flow đồng bộ ván cờ: Client → Server → Client

Tài liệu ngắn giải thích một nước đi đi từ máy người chơi A, qua server, rồi tới máy người chơi B.

## 1. Có những ai tham gia

```mermaid
flowchart LR
    A["Client A<br/>(kính hoặc PC)<br/>React app"]
    B["Client B<br/>(kính hoặc PC)<br/>React app"]

    subgraph Vercel["Vercel"]
        H["api/game.ts<br/>(handler)"]
        S["server/game.ts<br/>(luật + logic)"]
    end

    R[("Upstash Redis<br/>lưu ván cờ")]
    P{{"Pusher<br/>giữ WebSocket"}}

    A -- "HTTP POST /api/game" --> H
    H --> S
    S <-- "đọc / ghi" --> R
    S -- "trigger 'state'" --> P
    P -- "WebSocket push" --> A
    P -- "WebSocket push" --> B
    H -- "HTTP response" --> A
```

| Thành phần | Vai trò | Nếu so với game engine |
|---|---|---|
| Client (`src/`) | Vẽ bàn cờ, nhận input, gửi nước đi | Game client |
| `api/game.ts` | Cửa nhận request HTTP, chuyển vào logic | Network transport / RPC entry |
| `server/game.ts` | Kiểm tra luật, quyết định nước đi hợp lệ hay không | **Authoritative server** |
| Redis | Lưu trạng thái ván cờ giữa các request | Room state / Room properties |
| Pusher | Đẩy trạng thái mới xuống mọi client đang xem phòng | Phần "auto sync" của engine |

> Engine (Photon, Netcode, ...) gom hết 4 thứ dưới vào một hộp đen nên bạn chỉ thấy "tự sync".
> Ở đây chúng được tách ra: **server tự kiểm tra rồi mới phát**, client không bao giờ tự quyết trạng thái cuối.

## 2. Một nước đi, từng bước

```mermaid
sequenceDiagram
    autonumber
    actor UA as Người chơi A
    participant A as Client A
    participant H as api/game.ts
    participant S as server/game.ts
    participant R as Redis
    participant P as Pusher
    participant B as Client B

    UA->>A: Pinch chọn quân, chọn ô đích
    A->>A: Kiểm tra sơ bộ + vẽ trước (optimistic)
    A->>H: POST {action:"move", move:"e2e4", version, playerId}
    H->>S: handleGameRequest(req)
    S->>R: get(code)
    R-->>S: GameRecord (danh sách nước đi)
    S->>S: Kiểm tra: đúng người? đúng lượt? đúng version? nước hợp lệ?
    S->>R: put(rec) — lưu nước mới, version+1
    S->>P: trigger("game-1234", "state", state)
    par Đẩy cho mọi người trong phòng
        P-->>B: state mới (WebSocket)
        P-->>A: state mới (WebSocket)
    end
    S-->>H: {status:200, state}
    H-->>A: HTTP 200 + state
    B->>B: setState → vẽ lại bàn cờ, "Your move"
```

### Code nằm ở đâu

| Bước | Việc | File |
|---|---|---|
| 1 | Pinch / Enter trên ô cờ | `activate` — [src/GamePage.tsx:181](src/GamePage.tsx:181) |
| 2 | Vẽ trước nước đi (optimistic) | [src/GamePage.tsx:162](src/GamePage.tsx:162) |
| 3 | Đóng gói và gửi POST | `sendMove` [src/api.ts:61](src/api.ts:61) → `fetch` [src/api.ts:36](src/api.ts:36) |
| 4 | Vercel nhận request, parse body | `handler` [api/game.ts:15](api/game.ts:15) → [api/game.ts:29](api/game.ts:29) |
| 5–6 | Đọc ván cờ từ Redis | [server/game.ts:154](server/game.ts:154) |
| 7 | Kiểm tra version và luật cờ | [server/game.ts:215](server/game.ts:215), [server/game.ts:221](server/game.ts:221) |
| 8 | Lưu vào Redis | [server/game.ts:234](server/game.ts:234) |
| 9 | Phát qua Pusher | `changed` [server/game.ts:148](server/game.ts:148) → `publish` [server/realtime.ts:34](server/realtime.ts:34) |
| 10–11 | Client nhận push | `channel.bind('state')` [src/realtime.ts:20](src/realtime.ts:20) |
| 12–13 | Trả HTTP response cho A | [api/game.ts:31](api/game.ts:31) → [src/GamePage.tsx:165](src/GamePage.tsx:165) |
| 14 | B cập nhật màn hình | `onState` [src/GamePage.tsx:97](src/GamePage.tsx:97) |

## 3. Vì sao cần cả Pusher lẫn Vercel

```mermaid
flowchart TB
    subgraph HTTP["HTTP (Vercel)"]
        direction LR
        c1[Client] -- "hỏi" --> s1[Server]
        s1 -- "trả lời rồi đóng" --> c1
    end
    subgraph WS["WebSocket (Pusher)"]
        direction LR
        s2[Pusher] -- "đẩy bất cứ lúc nào" --> c2[Client]
    end
```

- **HTTP chỉ một chiều:** client hỏi thì server mới trả lời. Server **không tự gọi** được client B.
- **Vercel là serverless:** function chạy xong là tắt, không giữ được kết nối lâu dài.
- **Pusher** giữ sẵn WebSocket với mọi client. Server chỉ cần nói "phát cái này vào phòng 1234", Pusher lo việc đẩy xuống.

## 4. Lưới an toàn

```mermaid
flowchart LR
    Start([Vào trang game]) --> G[GET trạng thái]
    G --> Q{Server có cấu hình Pusher?}
    Q -- Có --> L[Nghe WebSocket<br/>+ GET dự phòng mỗi 15s]
    Q -- Không --> F[Poll GET mỗi 1s]
    L -- "mất kết nối" --> F
    F -- "kết nối lại" --> L
```

- Nếu Pusher lỗi hoặc mất mạng, app tự quay về hỏi server mỗi giây (`tick`, [src/GamePage.tsx:87](src/GamePage.tsx:87)).
- **`version`** chống dữ liệu cũ: mỗi thay đổi tăng version lên 1. Client bỏ qua state có version cũ hơn, server từ chối nước đi gửi kèm version đã lỗi thời (409 "Out of date").

## 5. Tóm tắt một câu

**Client gửi ý định → server kiểm tra và ghi vào Redis → Pusher đẩy kết quả cho mọi người → mỗi client vẽ lại theo đúng state của server.**
