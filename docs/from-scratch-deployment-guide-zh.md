# Reactive Stop Order MVP 从零部署测试手册

这份手册是给“刚拿到这个项目、想从零开始完整部署和测试”的人准备的。

目标是让你从一个已有 `.env` 的项目出发，完成下面整条流程：

1. 本地测试
2. 部署新的测试代币
3. 创建新的 Uniswap Pair
4. 注入新的流动性
5. 部署新的 Callback 合约
6. 创建新的止损订单，并为这笔订单部署新的 order-specific Reactive 合约
7. 用脚本根据实时 reserves 自动计算 trigger 扰动
8. 查询最终状态

这份文档默认你：

- 使用 macOS / zsh
- 已经拿到这个项目代码
- 项目里的 `.env` 已经存在
- 你想要一次“干净的新环境测试”，而不是复用旧地址

---

## 1. 这个流程会创建什么新东西

如果你从零重新跑一遍，通常会新创建这些链上对象：

- 新的 `TK1` 测试代币
- 新的 `TK2` 测试代币
- 新的 `TK1/TK2 Pair`
- 新的流动性
- 新的 `Callback` 合约
- 新的 order-specific `Reactive` 合约
- 新的止损订单

所以“从零开始”不是只重新下单，而是重新搭一套新的 demo 环境。

---

## 2. 先确认你现在 `.env` 里有哪些变量

你当前项目里的 `.env` 已经有这些变量：

```bash
DESTINATION_RPC=...
DESTINATION_PRIVATE_KEY=...
REACTIVE_RPC=...
REACTIVE_PRIVATE_KEY=...
DESTINATION_CALLBACK_PROXY_ADDR=...
CLIENT_WALLET=...
PAIR_ADDR=...
TOKEN_ADDR=...
SELL_TOKEN0=true
ORDER_AMOUNT=1000000000000000000
COEFFICIENT=10000
THRESHOLD=8000
```

说明：

- 里面旧的 `PAIR_ADDR` 和 `TOKEN_ADDR` 是旧测试留下来的值
- 当你从零重新部署后，这两个值会被新的地址替换
- `DESTINATION_RPC`、`REACTIVE_RPC`、私钥、`DESTINATION_CALLBACK_PROXY_ADDR` 这些基础变量可以继续沿用

---

## 3. 正式开始之前

### 第一步：进入项目目录

```bash
cd /path/to/reactive-smart-contract-demos-stop-order-mvp
```

### 第二步：加载 `.env`

```bash
set -a
source .env
set +a
```

### 第三步：确认关键变量真的加载成功

```bash
echo $DESTINATION_RPC
echo $REACTIVE_RPC
echo $CLIENT_WALLET
echo $DESTINATION_CALLBACK_PROXY_ADDR
```

如果这些值是空的，就不要继续。

---

## 4. 先做本地单元测试

```bash
FOUNDRY_OFFLINE=true forge test
```

如果这里不过，先不要继续链上部署。

---

## 5. 部署新的测试代币

### 部署新的 `TK1`

```bash
forge create --broadcast \
  --rpc-url "$DESTINATION_RPC" \
  --private-key "$DESTINATION_PRIVATE_KEY" \
  src/demos/uniswap-v2-stop-order/UniswapDemoToken.sol:UniswapDemoToken \
  --constructor-args TK1 TK1
```

记下输出里的：

- `Deployed to:` 这是新的 `TOKEN0_ADDR`
- `Transaction hash:` 这是新的 `TOKEN0_DEPLOY_TX`

### 部署新的 `TK2`

```bash
forge create --broadcast \
  --rpc-url "$DESTINATION_RPC" \
  --private-key "$DESTINATION_PRIVATE_KEY" \
  src/demos/uniswap-v2-stop-order/UniswapDemoToken.sol:UniswapDemoToken \
  --constructor-args TK2 TK2
```

记下输出里的：

- `Deployed to:` 这是新的 `TOKEN1_ADDR`
- `Transaction hash:` 这是新的 `TOKEN1_DEPLOY_TX`

### 把新的 token 地址写进当前终端

```bash
export TOKEN0_ADDR=这里替换成TK1的新地址
export TOKEN1_ADDR=这里替换成TK2的新地址
```

---

## 6. 创建新的 Pair

```bash
cast send 0x7E0987E5b3a30e3f2828572Bb659A548460a3003 \
  "createPair(address,address)" \
  --rpc-url "$DESTINATION_RPC" \
  --private-key "$DESTINATION_PRIVATE_KEY" \
  "$TOKEN0_ADDR" "$TOKEN1_ADDR"
```

你需要从输出日志里记下：

- 新的 `PAIR_ADDR`
- `PAIR_CREATE_TX`

### 把新 Pair 地址写进当前终端

```bash
export PAIR_ADDR=这里替换成新PAIR地址
```

---

## 7. 给新的 Pair 注入流动性

### 把 `TOKEN0` 打进 Pair

```bash
cast send "$TOKEN0_ADDR" \
  "transfer(address,uint256)" \
  --rpc-url "$DESTINATION_RPC" \
  --private-key "$DESTINATION_PRIVATE_KEY" \
  "$PAIR_ADDR" 10000000000000000000
```

### 把 `TOKEN1` 打进 Pair

```bash
cast send "$TOKEN1_ADDR" \
  "transfer(address,uint256)" \
  --rpc-url "$DESTINATION_RPC" \
  --private-key "$DESTINATION_PRIVATE_KEY" \
  "$PAIR_ADDR" 10000000000000000000
```

### 调用 `mint(address)` 正式生成流动性

```bash
cast send "$PAIR_ADDR" \
  "mint(address)" \
  --rpc-url "$DESTINATION_RPC" \
  --private-key "$DESTINATION_PRIVATE_KEY" \
  "$CLIENT_WALLET"
```

---

## 8. 先部署新的 Callback 合约

如果你想让前端网页在部署后自动带出默认值，建议在这一步之前先把这些变量设好：

```bash
export TOKEN_ADDR=这里替换成你这次真正要卖出的 token
export COEFFICIENT=10000
export THRESHOLD=9500
export SELL_TOKEN0=true
export AMOUNT_TOKENS=1
```

说明：

- `TOKEN_ADDR`
  用来给前端自动填“Sell token address”
- `COEFFICIENT`
  用来给前端自动填价格计算系数
- `THRESHOLD`
  用来给前端自动填默认止损线
- `SELL_TOKEN0`
  用来给前端自动勾选卖出方向
- `AMOUNT_TOKENS`
  只影响前端默认显示的 token 数量，不是链上强制变量

如果你不设这些值，部署脚本还是能跑，只是网页自动填充会不完整。

```bash
./scripts/uniswap-v2-stop-order/deploy.sh
```

如果成功，它会输出：

- `CALLBACK_ADDR`
- `PAIR_ADDR`
- `ROUTER_ADDR`

### 把新合约地址写进当前终端

```bash
export CALLBACK_ADDR=这里替换成新的Callback地址
export ROUTER_ADDR=0xC532a74256D3Db42D0Bf7a0400fEFDbad7694008
```

注意：

- 现在 `deploy.sh` 只负责先部署 `Callback`
- `Reactive` 不再在这一步提前部署
- 新版流程会在 `create-order.sh` 之后，按这笔订单的真实参数部署一份新的 order-specific `Reactive`

---

## 9. 准备这次新测试的订单参数

```bash
export TOKEN_ADDR="$TOKEN0_ADDR"
export SELL_TOKEN0=true
export ORDER_AMOUNT=1000000000000000000
export COEFFICIENT=10000
export THRESHOLD=9500
```

如果你要顺手让网页默认显示 1 token，可以再加：

```bash
export AMOUNT_TOKENS=1
```

### 9.0 这些变量是不是每次都要重新设

不一定要从零部署全部合约，但**每次开始一轮新订单测试前**，都建议重新确认这些变量：

- `TOKEN_ADDR`
- `SELL_TOKEN0`
- `ORDER_AMOUNT`
- `COEFFICIENT`
- `THRESHOLD`

如果你要让网页自动填充更准确，也建议一起确认：

- `AMOUNT_TOKENS`

可以这样理解：

- `TOKEN_ADDR / SELL_TOKEN0 / ORDER_AMOUNT / COEFFICIENT / THRESHOLD`
  是“这轮订单测试”的核心参数
- `AMOUNT_TOKENS`
  主要是网页输入框的默认显示值

### 9.0.1 什么时候要从零部署，什么时候不用

#### 需要从零部署

如果你要：

- 重建新的 token
- 重建新的 pair
- 重建新的流动性
- 重建新的 callback / reactive

那就是完整从零部署，应该从第 5 步开始。

#### 不需要从零部署

如果你已经有：

- 可用的 `TOKEN0_ADDR`
- 可用的 `TOKEN1_ADDR`
- 可用的 `PAIR_ADDR`
- 可用的 `CALLBACK_ADDR`

而你只是想重新下新的一单来测试，那么通常不用从头部署。

这时只需要回到：

- 第 9 步：重新确认订单参数
- 第 10 步：重新 approve
- 第 11 步：重新 create order
- 第 14 / 15 步：重新 trigger 和查状态

### 9.0.2 如果是网页测试，这些变量在第几步最该设

如果你的目标是：

- 部署完合约后网页能自动带地址
- 网页也能自动带默认 token amount / threshold

那么最推荐的顺序是：

1. 在第 8 步之前先设：
   - `TOKEN_ADDR`
   - `COEFFICIENT`
   - `THRESHOLD`
   - `SELL_TOKEN0`
   - `AMOUNT_TOKENS`
2. 再跑第 8 步 `deploy.sh`
3. 后面的 `create-order.sh` 会在创建订单后把新的 `Reactive` 地址也写进前端配置
4. 网页打开后就会自动带出这些值

---

## 9.2 新版流程里，`TOKEN_ADDR` 不再是 trigger 的单一真相来源

旧版排查里，一个高频问题是：

- `.env` 里的 `TOKEN_ADDR` 和订单真实 `tokenSell` 漂移
- 结果 approve / trigger 方向都可能做错

新版流程里：

- `approve` 仍然要用你准备卖出的 token
- 但 `trigger-demo.sh` 会优先从 `CALLBACK_ADDR + ORDER_ID` 读取链上真实订单
- 它会自动识别 `sellToken0 / coefficient / threshold / pair`
- 然后再根据实时 reserves 计算真正需要的 input/output

所以现在最稳的做法是：

1. 创建订单后，记下 `ORDER_ID`
2. 用 `getOrderView(orderId)` 确认订单内容
3. 让 `trigger-demo.sh` 直接读取这笔订单，而不是继续手填旧的扰动参数

---

## 9.1 为什么这里建议把 `THRESHOLD` 调成 `9500`

我们这次实际跑通后发现：

- 如果 `THRESHOLD=8000`
- 而初始 Pair 流动性大约是 `10 / 10`

那么要把价格真的打到触发线以下，往往需要比较大的价格扰动。  
这会带来两个问题：

1. 测试币消耗会明显变大
2. 你虽然最终能触发，但中间可能要试很多次，过程不够顺

所以如果你的目标是：

- 先验证功能有没有跑通
- 更容易看到 `Reactive / Callback` 的状态变化
- 尽量少消耗测试币

那么更推荐先用：

```bash
export THRESHOLD=9500
```

这样做的好处是：

- 你只需要比较小的价格变化，就更容易看到状态变化
- 更适合第一次完整演示
- 更容易做“轻扰动不触发 / 重扰动触发”的对比测试

等你确认整条链跑通以后，再去把阈值降回 `8000` 做更严格的测试也可以。

---

## 10. 先给 Callback 授权

```bash
cast send "$TOKEN_ADDR" \
  "approve(address,uint256)" \
  --rpc-url "$DESTINATION_RPC" \
  --private-key "$DESTINATION_PRIVATE_KEY" \
  "$CALLBACK_ADDR" "$ORDER_AMOUNT"
```

---

## 11. 创建新的止损订单

```bash
./scripts/uniswap-v2-stop-order/create-order.sh
```

这个脚本现在会做两件事：

1. 先在 Sepolia 创建新的 stop order
2. 再按这笔订单的真实参数，在 Lasna 部署一份新的 order-specific `Reactive`，并自动执行 `repairSubscriptions()`

如果成功，它会输出：

- `ORDER_ID`
- `REACTIVE_ADDR`

一般第一次新环境下的订单 `orderId` 会是 `0`，但不要硬编码，优先使用脚本输出的 `ORDER_ID`。

---

## 12. 先查订单有没有真的创建成功

### 查询 Callback 侧订单状态

```bash
cast call "$CALLBACK_ADDR" "getOrderView(uint256)" "$ORDER_ID" --rpc-url "$DESTINATION_RPC"
```

### 查询 Reactive 侧有没有追踪到订单

```bash
cast call "$REACTIVE_ADDR" "getTrackedOrder()" --rpc-url "$REACTIVE_RPC"
```

如果这里不再报 `No tracked order`，说明新的 Reactive 合约已经开始追踪这笔订单。

---

## 13. 新版 trigger-demo 不再手填扰动参数

现在 `trigger-demo.sh` 会自动做这些事：

1. 从 `CALLBACK_ADDR + ORDER_ID` 读取真实订单
2. 从 Pair 读取当前实时 reserves
3. 按 Uniswap V2 fee 公式反推“刚好能过 threshold”的最小 input
4. 再自动加一个小 buffer，避免只差一点点还没过线
5. 用计算出来的 input / output 去执行 transfer + swap

所以新版流程里，你不需要再手动设：

- `TRANSFER_AMOUNT`
- `AMOUNT0_OUT`
- `AMOUNT1_OUT`

如果你想先看计划、不真正发交易，可以：

```bash
export TRIGGER_DEMO_DRY_RUN=1
./scripts/uniswap-v2-stop-order/trigger-demo.sh
unset TRIGGER_DEMO_DRY_RUN
```

dry run 会告诉你：

- 当前 observed price
- threshold
- 最小 input
- 推荐 input
- 计划中的 `amount0Out / amount1Out`

---

## 14. 执行触发脚本

```bash
./scripts/uniswap-v2-stop-order/trigger-demo.sh
```

这个脚本会：

1. 读取订单和 pair 当前状态
2. 自动计算能把 observed price 打到 threshold 以下的输入量
3. 向 Pair 转入计算好的 sell token
4. 调用 Pair 的 `swap(...)`
5. 让 Pair 产生新的 `Sync` 事件

### 第 14 步你最该看什么

这个脚本会先打印一份 trigger plan，然后在非 dry-run 时再发两笔交易：

1. `Sending calculated token transfer into the pair...`
2. `Executing calculated pair swap...`

你最该记和最该看的值是：

- plan 里的 `observed before` / `threshold`
- plan 里的 `recommended input`
- 第一笔的 `transactionHash`
  这是 `PRICE_DISTORT_TRANSFER_TX`
- 第二笔的 `transactionHash`
  这是 `PAIR_SWAP_TX`
- 第二笔输出里有没有 `Sync` 事件
- 第二笔输出里有没有 `Swap` 事件
- 两笔交易的 `status` 是否都是 `1`

只要这些条件成立，就说明：

`trigger-demo 脚本本身是成功执行了，Pair 储备也真的被改变了，而且这次扰动是按实时 reserves 算出来的，不是拍脑袋填的。`

---

## 15. 触发后再次检查状态

### 再查 Callback 状态

```bash
cast call "$CALLBACK_ADDR" "getOrderView(uint256)" "$ORDER_ID" --rpc-url "$DESTINATION_RPC"
```

Callback 状态含义：

- `0` = `Created`
- `1` = `Armed`
- `2` = `Triggered`
- `3` = `Executed`
- `4` = `Failed`
- `5` = `Cancelled`

这个返回值结构是：

1. `orderId`
2. `pair`
3. `client`
4. `sellToken0`
5. `amount`
6. `coefficient`
7. `threshold`
8. `state`
9. `failureReason`

这里你最需要盯的其实是最后两个：

- `state`
- `failureReason`

### 再查 Reactive 状态

```bash
cast call "$REACTIVE_ADDR" "getTrackedOrder()" --rpc-url "$REACTIVE_RPC"
```

这个返回值结构是：

1. `orderId`
2. `pair`
3. `client`
4. `sellToken0`
5. `coefficient`
6. `threshold`
7. `state`
8. `failureReason`

同样地，这里最重要的也是最后两个：

- `state`
- `failureReason`

### 第 15 步怎么判断“没有变化”

如果你查完之后仍然看到：

- `Callback state = 0`
- `Reactive state = 1`

那表示：

- Callback 订单仍然只是 `Created`
- Reactive 只是 `Armed`
- 说明价格虽然变化了，但还没有跨过 threshold

这通常对应“轻扰动测试”的预期结果。

### 第 15 步怎么判断“已经变化”

如果你开始看到这些结果，就说明系统开始真正动作了：

- `Reactive state = 2`
  说明已经 `Triggered`
- `Callback state = 2`
  说明 Callback 进入执行中
- `Callback state = 3`
  说明执行成功，`Executed`
- `Callback state = 4`
  说明执行失败，`Failed`

如果你看到：

- `Callback state = 3`
- `Callback failureReason = 0`

就表示这笔止损单已经**成功执行**。

### 这次成功案例的经验

我们这次跑通时，最重要的判断标准其实是：

- `Callback state = 3`
- `Callback failureReason = 0`

这已经足够证明：

`止损单成功触发并执行了。`

至于 `Reactive` 直接查询的值，**在新版双状态模型里，不一定会把最终执行态同步反映到 RN-side storage**。  
也就是说，你有可能看到：

- `Callback state = 3 Executed`
- 但 `getTrackedOrder()` 仍然显示 `Armed`

这不代表 Reactive 没工作，而是：

- callback 的终态已经证明自动执行成功
- RN 可读 storage 和 ReactVM 内部执行态不是同一份 state

所以在最终成功判断上，建议优先相信：

1. `Callback` 状态
2. Pair / callback / reactive 的事件轨迹
3. delivery diagnostics

---

## 16. 每次从零重跑时，建议记录哪些资料

### 地址

- `CLIENT_WALLET`
- `TOKEN0_ADDR`
- `TOKEN1_ADDR`
- `PAIR_ADDR`
- `CALLBACK_ADDR`
- `REACTIVE_ADDR`
- `ROUTER_ADDR`

### 交易哈希

- `TOKEN0_DEPLOY_TX`
- `TOKEN1_DEPLOY_TX`
- `PAIR_CREATE_TX`
- `TOKEN0_TO_PAIR_TX`
- `TOKEN1_TO_PAIR_TX`
- `MINT_LIQUIDITY_TX`
- `CALLBACK_DEPLOY_TX`
- `REACTIVE_DEPLOY_TX`
- `APPROVAL_TX`
- `ORDER_CREATION_TX`
- `PRICE_DISTORT_TRANSFER_TX`
- `PAIR_SWAP_TX`

---

## 17. 最容易出错的地方

### 忘记重新导出新地址

每次从零部署后，最容易忘的是：

- `TOKEN0_ADDR`
- `TOKEN1_ADDR`
- `PAIR_ADDR`
- `CALLBACK_ADDR`
- `REACTIVE_ADDR`

### 只创建了订单，但没查 Reactive

最关键的一步之一是：

```bash
cast call "$REACTIVE_ADDR" "getTrackedOrder()" --rpc-url "$REACTIVE_RPC"
```

如果这里还是 `No tracked order`，说明自动监听链没有真正接上。

### 订单参数和脚本参数漂移

旧版经常会遇到：

- `.env` 里的 `TOKEN_ADDR`
- 手填的 `TRANSFER_AMOUNT / AMOUNT*_OUT`
- 链上订单真实参数

三者互相漂移。

新版流程里：

- `trigger-demo.sh` 会优先读取链上订单
- 扰动参数也按当前 reserves 自动重算

所以这类问题会明显减少；你最该保证的是：

- `ORDER_ID` 是当前这一单
- approve 用的 token 确实是订单的 sell token

### 流动性不完整

如果你只给 Pair 打了一边 token，没有完成 `mint(address)`，那 Pair 虽然存在，但不能算真正准备好。

---

## 18. 最后用一句话概括从零流程

从零开始完整测试这项目，顺序就是：

`加载 .env -> 本地 forge test -> 部署两个新 token -> 创建新 pair -> 注入流动性 -> 部署新 callback -> approve -> create order 并部署 order-specific reactive -> 查 reactive 是否追踪 -> 自动计算 trigger -> 再查最终状态`
