# Components - behavior reference

What every component on the canvas does, mechanically, and what happens when
components are wired together. This is the reference to read before designing
new components (especially the applied-AI ones): each entry says what the
component **is** in the registry, what the **vendor preset defaults** are, how
the **engine processes** its requests, what its **connections** do to its
neighbors, how **faults** affect it, and which **numbers** its card shows and
what they mean.

Sources: the vendored engine (`src/vendor/sim/sim/` - upstream
the vendored engine, MIT), the Buildsys mapping (`src/lib/sim/topology.ts`,
`src/lib/registry.ts`), and the contract tests
(`src/lib/sim/behaviour.test.ts`, `src/lib/sim/engine.test.ts`) named per
component. Line-level citations were used while writing this; the behavior
mechanics below are the upstream ones verbatim except one Buildsys patch,
flagged where it occurs: edge selection excludes crashed targets when a live
alternative exists (applies to the lb/gateway single-pick routing).

For the design/UI side of these cards see
[`DESIGN_SYSTEM.md`](./DESIGN_SYSTEM.md); for the simulation API and data
flow see [`SIMULATION.md`](./SIMULATION.md).

---

## 0. Shared engine mechanics (every component)

Understanding these mechanisms explains almost every emergent behavior.

**Admission.** Every request entering a node goes through the engine’s
`enter()` pipeline (`sim/engine.ts`): crash check first (a down node fails
arrivals as `crashed` before any behavior code runs - no tokens spent, no
probes counted), then pause parking, then either the kind’s `onAdmit` hook or
the default `serve` path. `onAdmit` can return `handled` (kind resolved it -
limiters, breakers, queues), `shed` (booked as a shed), `passthru`
(zero-service dispatch that bypasses slot/queue checks entirely), or fall
through to `serve`.

**Slots, queues, shedding.** `serve` kinds occupy `instances × capacity`
slots. A request that finds a free slot starts service; otherwise it joins a
FIFO waiting line up to `queueLimit`; beyond that it is **shed** (failed
instantly, reason `shed`). Slot check precedes queue check, so with
`queueLimit: 0` a request arriving at a free slot is still served - only
overflow sheds. Service time is a gamma draw (mean `serviceMs`, shape
`1/serviceCv²`; `cv ≤ 0.01` ⇒ deterministic; `serviceMs ≤ 0` ⇒ no draw, no RNG
consumption). Queue-length and capacity are read live from config on every
admission, so inspector edits and slider drags affect subsequent requests.

**Blocking vs pass-through.** Kinds declare `blocksOnDownstream`:

- *Blocking* kinds (**service**, **worker**, **lambda**) hold their slot from
  service start until the *whole* downstream join resolves - own work, retry
  backoffs, and downstream waits included. A slow dependency therefore pins
  the caller’s slots: the caller queues and sheds while doing no work of its
  own. This is thread-per-request exhaustion, modelled faithfully.
- *Non-blocking* kinds (everything else) release their slot the instant their
  own service ends, before downstream dispatch. Their outgoing edges are a
  fan-out feed, not a held thread. (The request still resolves only when the
  downstream join completes - slot freedom and request completion are
  different events.)

**Routing.** Default is fan-out (`route: 'all'`): every outgoing edge is
called in parallel and joined - **any child failure fails the parent** with
that reason, and parent latency = own time + slowest child. Kinds that declare
`route: 'one'` (lb, gateway) pick exactly one edge (see Load
Balancer). No outgoing edges ⇒ the request completes at this node. A hop/loop
ceiling (32 hops, call budget) fails runaway cycles as `depth` instead of
spinning forever - loops terminate, they don’t hang the simulation.

**Edge selection** (`pickWeightedOrLeastLoaded`): cut (partitioned) edges are
excluded first; crashed/restarting targets are excluded when a live
alternative exists (Buildsys patch - real balancers health-check). Uniform
weights ⇒ least-loaded target by `(busy + waiting) / effectiveCapacity`,
ties by index. Differing weights ⇒ weighted-random, one draw. If every
backend is down it falls back to the first routable edge so failures read
`crashed` at the target; if every edge is cut the call fails `no-route`.

**Timeouts and retries** are caller-side engine machinery. The caller’s
`timeoutMs` arms a deadline per attempt (edge latency counts against it);
on timeout the call is **not cancelled** - it keeps its downstream slot and
finishes abandoned in the background, which is how retry amplification
compounds. Retries re-issue the *same* edge after exponential backoff
(25ms·2^(n−1)·jitter), skipping `depth`/`no-route`; observers (breakers) see
every attempt individually. A blocking caller keeps its slot through backoff
and all retries.

**Error rolls.** At own-service completion, before any kind hook: the node’s
`errorRate` roll, then an injected `errors`-fault roll. So a rate-limiter
token or breaker probe already spent at admission is **not refunded** when the
node’s own error roll then fails the request. Kind hooks (cache hit decision,
breaker accounting) only see requests that survived both rolls.

**RNG determinism.** Classification rolls (read/write, hot-key) are drawn
unconditionally at admission so replay doesn’t depend on slider values;
zero-service kinds draw nothing. Same topology + seed + steps ⇒ same numbers.

### Faults primer

One fault per node; re-injection replaces. Kinds: `crash`, `crash-instance`,
`slow`, `errors`, `partition`, `restart`, `pause`.

- **Crash / restart** (restart auto-heals after `downMs`, default 2000ms):
  arrivals fail `crashed` at the door before any behavior code. In-flight
  work fails at its scheduled completion (or is reclaimed immediately if
  parked). Engine waiting queues are killed instantly; **self-managed
  behavior queues (db/replica pools) survive and drip through** full service
  times, failing at completion - or succeeding if healed first. Only cache/
  CDN clear their keyed state on crash (`onMemoryLost`); bucket counters,
  breaker phase, and lock state elsewhere survive verbatim.
- **Crash-instance:** one machine dies; capacity drops by that instance’s
  slots, instance-0 work fails, queues stay. Only kinds with an instance
  model (`scaleField: 'instances'`) are eligible - in the current catalog:
  service, worker, db, cache, lb, apigateway. Refused for: client, queue,
  streambroker, lambda, objectstore, replica, cdn, ratelimiter, breaker.
  With 1 instance it degenerates to a whole-node crash. Buildsys’s fault UI
  exposes full `crash`, not crash-instance.
- **Slow:** multiplies drawn service time (and service surcharges) by the
  factor (default ×5 in Buildsys’s injection), applied at service start only.
  Queue waits, downstream waits, backoff, and timestamp-based mechanisms
  (bucket refill, breaker windows) are **not** stretched. RNG stream unchanged.
- **Pause (Buildsys “stall”):** arrivals park at the door (caller timeouts
  keep running, so callers may time out and retry - duplicating work that
  later also completes); in-service completions and answers shift by the
  pause length; nothing fails by itself. Default 2000ms if no duration given;
  the Buildsys schedule carries the stall window as `pauseMs`.
- **Errors fault:** independent failure roll after `errorRate`, before hooks.
- **Partition:** the edge fails at the *caller* as `partitioned` (target
  untouched, retries apply). Production→consumer pull edges (queue→worker)
  are **not** consulted by partitions - pulling bypasses edge dispatch.

---

## 1. Client

**Registry:** `client` → vendor `client` · Compute
**Preset:** capacity 1, serviceMs 0, queueLimit 0, timeout 1000ms, retries 0,
offered rps 50 (Buildsys splits the global slider value evenly across clients)

**What it is.** The traffic source. It serves nothing; it generates requests
and waits for answers.

**Mechanics.** Root requests are created directly (own time 0, no admission
pipeline, no fault check - crashing or slowing a client node does not stop
generation; pause is not offered). Inter-arrival gaps follow the effective
rate under the traffic pattern: `steady` is paced evenly (Buildsys patch -
the dialled rate is the delivered rate, without Poisson bursts), while
shaped patterns draw exponential gaps: `ramp` climbs
0→rps over the period; `spike` alternates 0.1× quiet with 4× bursts in the
last tenth of each cycle (mean ≈ half baseline); `diurnal` is a cosine
0.25×–2× (mean 1.125× baseline); `bursty` emits clumps averaging `burstSize`
at the same mean rate; `herd` adds `herdSize` simultaneous callers once per
period (optionally jittered over `herdSpreadMs`). Each root draws one key
(Zipf-skewed when `keySkew > 0`, key 0 = hottest) that every downstream call
inherits unchanged - this is how hot-key scenarios reach shards and stores.

**Connections.** Downstream: fan-out to *every* outgoing edge (two wires =
two parallel calls per request, joined - that is also how a client legitimately
drives a CDN path and a gateway path in parallel).
Its `timeoutMs` (default 1000) bounds each first-hop attempt; its `retries`
re-issue the same edge. Upstream: a client wired *into* another node is just
a zero-service pass-through target.

**Numbers on card.** Primary: offered rate (“sent”). Beside it: p99 latency
when route stats exist (else ok rate), and failing %. Spark: arrival rate.

**Inspector knobs:** traffic pattern, period, burst size, herd size/spread,
key spread, timeout, retries (the rate itself is the topbar slider, split
evenly if several clients exist).

**Verified by:** low-load completion, multi-client splitting, spike/bursty/
diurnal/herd pattern scenarios in `behaviour.test.ts`.

## 2. Load Balancer

**Registry:** `load-balancer` → vendor `lb` · Networking
**Preset:** 256 slots/instance, 0.5ms service, queue 1024, timeout/retries 0;
Buildsys default 1 instance (Resources replicas or Configuration replicas)

**What it is.** An event-loop proxy: it spends ~0.5ms deciding, then hands the
request to exactly one backend. It never blocks on the backend - a slow
backend pins backend slots, not LB slots.

**Mechanics.** Real slots and a real FIFO (sheds when the queue fills, though
at 256×instances slots that is rare). Routing is `pickWeightedOrLeastLoaded`
(see Shared mechanics): uniform edge weights ⇒ least-loaded backend, so load
skews toward faster/less-loaded targets automatically; differing weights ⇒
weighted-random. Cut edges and crashed backends are skipped when alternatives
exist - killing one backend behind an LB is a non-event for success rate,
which is the health-check behavior the Buildsys patch restored (upstream
least-loaded alone prefers the idle crashed node, since a dead node’s load
reads as zero). Its own timeout/retries govern the single backend call;
a retry re-sends the *same picked backend*, it does not re-pick.

**Connections.** Upstream callers see one backend’s latency and failure as
their own. Downstream, the LB is the only kind that *chooses* - wiring more
backends adds capacity and removes single-backend failure as a client-visible
event. A crashed backend behind an LB with no other backend fails as
`crashed` at the target (fallback), not `no-route`.

**Faults.** Crash: arrivals refused `crashed` before routing; queue killed.
Crash-instance eligible (loses one instance’s slots). Slow: stretches the
0.5ms routing service, so under load the LB itself queues and sheds. Pause:
arrivals park at the door.

**Numbers on card.** Primary: throughput served/s. Beside it: p99 and waiting
count. Spark: throughput.

**Inspector knobs:** replicas (instances), slots per instance, typical latency
(serviceMs), queue limit.

**Verified by:** split-across-backends, crashed-backend failover, weighted
split, and faster-backend preference scenarios.

## 3. Server

**Registry:** `server` → vendor `service` · Compute
**Preset:** 8 slots/instance, 25ms service (cv 0.6), queue 64, timeout/retries 0

**What it is.** The general workhorse: thread-per-request application logic.
The single most important mechanic in the whole simulator lives here.

**Mechanics.** Default `serve` admission (slots = instances × capacity,
FIFO queue, shed when full). It **blocks on downstream**: after its own ~25ms
of work it parks, holding its slot until the entire fan-out join resolves -
including retry backoffs. Utilization counts only own-work, so a service
blocked on a slow database reads as partially idle while holding every slot:
it then queues and sheds at its own door (this cascade is the textbook
thread-exhaustion failure, and it falls out of the slot rules with no special
casing). Downstream is default fan-out: call every wired target in parallel,
fail if any fails, latency = own + slowest child.

**Connections.** Upstream: a caller’s slot is held for the server’s whole
response time, so server slowness propagates slot pressure upstream one hop
at a time. Downstream: with zero out-edges it completes at itself; with
several, it is a join point - one dead dependency fails every request that
routes through it (unless that dependency is itself load-balanced or
breaker-guarded). Timeout/retries here are the *caller-side* knobs for its
downstream calls; a timed-out downstream call keeps running abandoned and
keeps its downstream slot.

**Faults.** Crash: parked threads are reclaimed instantly (slots freed, join
fails `crashed`, retries suppressed); queued work is killed; in-service work
fails at completion. Crash-instance eligible. Slow stretches only its own
25ms - downstream wait is not stretched, but slots stay held longer through
the downstream call regardless.

**Numbers on card.** Primary: own-work utilisation %. Beside it: p99 and
waiting count. Spark: utilisation. (Note the subtlety: the busy % counts only
own work and excludes parked slots, so a blocked-on-db server can show <100%
busy while shedding - but its meter and health follow the held share, parked
slots included, so the card still reads as trouble.)

**Inspector knobs:** replicas, typical latency (serviceMs), slots/instance,
serviceCv, queue limit, random errors %, timeout, retries.

**Verified by:** ceiling (≈320 rps at 1×8×25ms), latency inflation near the
ceiling, scale-out raising the ceiling, backpressure shedding when its
database dies.

## 4. Cache

**Registry:** `cache` → vendor `cache` · Caching
**Preset:** 32 slots/instance, 3ms lookup (cv 0.4), queue 256, hit rate 0.8

**What it is.** A read-through lookup in front of a downstream store. The
slot *is* the lookup (~3ms); a miss is the caller’s wait, not the cache’s.

**Mechanics.** Two hit models, switched by `cacheKeys`:

- *Probabilistic (default):* each read rolls against `hitRate` (one draw per
  read, always, so model switches don’t shift the RNG stream). Hit ⇒ answer
  here, no downstream call.
- *Keyed (`cacheKeys` 1–64):* the cache remembers up to that many of the 64
  traffic keys, LRU-evicted, optionally expiring after `cacheTtlMs`. Hit rate
  is then *measured from the traffic*: skewed keys hit often, uniform spread
  hits ≈ keys/64. A successful downstream read fills the key; a downstream
  **write invalidates** it. Expired keys are dropped on next touch.

A miss with nothing wired behind it still completes here (“just slowly”) -
a cache with no downstream is not an error. Error rolls run before the hit
decision, so a failed lookup never rolls hit/miss.

**Connections.** Upstream callers are answered in ~3ms on hits and pay the
full downstream path on misses; the slot frees before the miss call, so cache
pressure never back-pressures the store’s caller beyond normal latency.
Downstream, the miss rate is the traffic multiplier every later tier sees:
80% hit rate means the next tier lives on 20% of reads - and layered caches
multiply (0.92 CDN × 0.8 cache ≈ 1.6% reaching the origin).

**Faults.** Crash/restart is the cache-specific lesson: keyed state is **wiped**
(the only kind that implements `onMemoryLost`), so the cache returns cold and
the downstream eats a refill storm on recovery. Crash-instance does *not*
clear keys. Slow stretches the lookup; pause defers hit decisions.

**Numbers on card.** Primary: hit %. Beside it: p99 and throughput served/s.
Spark: hit rate.

**Inspector knobs:** hit rate %, keys held (0 = probabilistic), forget-after
seconds, slots/instance, work variation, queue limit. Replicas/latency in
Resources as usual.

**Verified by:** cache-aside DB-load reduction, hit-rate 0%/100% extremes,
keyed-model capacity effect (4 keys vs 64 under skewed traffic).

## 5. CDN

**Registry:** `cdn` → vendor `cdn` · Networking
**Preset:** 256 slots/instance, 2ms service, queue 2048, hit rate 0.92

**What it is.** A cache whose whole story is the hit rate: at 0.92 the origin
behind it sees ~8% of offered load. Mechanically identical to Cache
(including the keyed model, same LRU/TTL rules, same crash wipe) except the
preset numbers and one counter: `originFetchRate` books a fetch at each miss
decision, whether or not the origin call then succeeds. Misses pay the full
origin path - there is no special “edge latency” discount in the model.

**Connections.** Sits at the edge: clients hit it first and get 2ms answers;
only misses propagate. Origin-fetch rate is the load your gateway/server tier
must actually be sized for. Two CDNs/caches in series multiply hit rates.

**Faults.** As Cache, except crash-instance is not offered (no instance
model). Slow stretches the 2ms edge service.

**Numbers on card.** Primary: hit %. Secondary: origin fetches/s and served/s.
Spark: hit rate.

**Inspector knobs:** same set as Cache (shared cache schema; registry default
hit rate 92%).

**Verified by:** origin-share-at-scale (3–20% band at 500 rps) and the
multiplicative two-layer system scenario.

## 6. Database

**Registry:** `database` → vendor `db` · Databases
**Preset:** 6 slots/instance, 30ms service (cv 0.7), queue 32, read fraction
0.9, write lock 15ms

**What it is.** A finite slot pool where reads and writes share the same
slots and the same drawn service time - differentiated only by the write lock.

**Mechanics.** Each request is classified once at admission (one roll:
read vs write by `readFraction`). At service start, a write waits
`lockMs × (writers already in service)` - first writer waits 0, second 15ms,
third 30ms - booked as *wait* (added after the slow-fault multiplier, so slow
does not stretch it, but slowed writers hold longer and raise later waits).
Reads never wait. The lock counter is fleet-global: adding instances adds
read slots but lets more writers be in flight at once, which can *increase*
lock waits - the write ceiling is serial: `1/lockMs` ≈ 66 writes/s at 15ms,
no matter the instance count. That ceiling, not slots, is what binds at
write-heavy loads. Reads/writes are booked at service start; the error roll
runs after commit bookkeeping, so a write that fails its roll has still
released its lock count correctly at drain.

**Connections.** Non-blocking: slot frees at service end, before any fan-out.
Upstream callers that block (servers) hold *their* slots for the repo’s whole
latency including lock waits - the classic cascade: lock queue → server slots
pinned → server queue sheds. Scaling reads means replicas (next section);
scaling writes means reducing write share or lock hold time, not instances.

**Faults.** Crash: pooled queue survives and drips through full service
times, failing at completion (or succeeding if healed mid-service) - the
counter-intuitive self-managed-pool behavior. Crash-instance eligible: lose
one instance’s slots and its in-flight writes. Slow stretches drawn service
(lock wait itself unscaled, but writers hold slots longer so waits grow).

**Numbers on card.** Primary: utilisation %. Beside it: p99, and mean lock
wait when contended (≥1ms) instead of waiting count. Spark: utilisation.
Inspector “Last simulation” + stats expose read/write rates and mean lock wait.

**Inspector knobs:** reads %, slots/instance, work variation, queue limit,
write lock wait, random errors %, replicas/latency via Resources.

**Verified by:** slot-ceiling saturation (~200 rps read ceiling at 1 instance,
bottleneck correctly named db), lock-bound write ceiling at 800 rps offered,
backpressure shedding upstream when the DB dies.

## 7. Read Replica

**Registry:** `read-replica` → vendor `replica` · Databases
**Preset:** 4 slots per replica, 20ms service, queue 64 per pool,
3 replicas, 50ms replication lag, read fraction 0.9 (registry default also 3)

**What it is.** A primary + read-replica set modeled as **two independent
slot pools**: writes (and optionally fresh reads) on the primary’s
`capacity` slots; other reads spread across `replicaCount × capacity` slots.
`instances` is ignored - replica count is the scaling knob.

**Mechanics.** Classification and routing freeze at admission: a write always
goes to the primary pool; a read goes to the primary only when `freshReads`
is on *and* its key’s visibility deadline (last write commit + lag) is still
in the future - judged at admission, so it burns a primary slot even if the
lag expires while it queues. Replica reads judge staleness at *service
start* (a read that queued past the lag turns fresh - lag is measured from
commit, not arrival). Writes claim a visibility lower bound at start and the
true deadline at commit. Each pool has its own FIFO but they share the
`queueLimit` value, so worst-case backlog is 2× the limit. On drain,
writes pump before reads.

**Connections.** Downstream of a server, reads scale out while the write
ceiling stays exactly the primary’s - a replica set fixes read saturation,
never write saturation. Stale reads are counted, not failed: the request
succeeds with possibly-old data (freshness is a quality metric, not an error).

**Faults.** Crash: queues survive and drip (self-managed pools); visibility
deadlines survive too. Crash-instance not eligible (no instance model).

**Numbers on card.** Primary: pooled utilisation %. Beside it: stale-read %
when stale reads are occurring (else p99), and waiting count.
Spark: utilisation. Stats expose stale-read rate and primary-read share.

**Inspector knobs:** replicas (replica count), reads %, replication lag,
slots per replica, work variation, queue limit. Latency via Resources.

**Verified by:** read scaling vs single DB at 300 rps, replica-count scaling
at 600 rps with the server tier scaled out of the way.

## 8. Message Queue

**Registry:** `message-queue` → vendor `queue` · Messaging
**Preset:** queueLimit 5000, ack serviceMs 1 (capacity/instances inert)

**What it is.** A buffer with instant acknowledgment. The producer’s request
**completes at enqueue**; the work happens later.

**Mechanics.** Admission: if waiting depth ≥ `queueLimit`, shed; else
`ackAndBuffer`: draw the ~1ms ack service time (booked as latency, delays
nothing), detach a copy of the job onto the waiting list, resolve the caller
successful **synchronously**, then wake any workers wired from this queue.
No error roll ever runs for an enqueue - failures surface later at the
worker. Two subtleties worth knowing: the detached copy does **not** inherit
the request’s routing key (it resets to key 0), and a crashed queue **loses
its buffered messages** (waiting list is killed on crash - silently, since
producers were already acked; the correctness tally counts them lost).

**Connections.** Upstream producers are fully decoupled: their latency is the
ack (~1ms) regardless of consumer speed, until the buffer fills - then shed.
Downstream, consumers *pull* (see Worker): queue→worker wiring is structural,
not a request flow, so cutting that edge does not stop draining, and a paused
queue does not stop already-buffered messages from being pulled (arrivals
park un-acked). Buffer growth = enqueue rate − drain rate; there is no
backpressure other than shed-at-limit. `queueLimit: 0` sheds everything.

**Faults.** Crash: buffered jobs lost, producers already acked. Slow: only
inflates the booked ack latency - ack stays instant, drain unaffected.
Crash-instance: refused (a queue has no instances).

**Numbers on card.** Primary: waiting depth. Secondary: in/out rates.
Spark: depth. The vessel drawing shows depth against limit.

**Inspector knobs:** queue limit (max waiting), ack cost (serviceMs direct).
Latency/replicas in Resources do not apply to a queue.

**Verified by:** producer success while workers lag, queue-fill shedding at
sustained overload, worker-failure invisibility to producers.

## 9. Worker

**Registry:** `worker` → vendor `worker` · Compute
**Preset:** 4 slots/instance, 25ms job service (cv 0.6), direct-push queue 0

**What it is.** A pull-based consumer: buffered work is pulled from its
wired queues, oldest message first - producers never push jobs into it.
(Calls wired straight into the worker are the exception; see Mechanics.)

**Mechanics.** Pulling is event-driven (enqueue wake, slot release, heal) -
there is no polling timer. On each wake: first drain its own direct-push
waiting line (calls wired straight into the worker outrank buffered jobs),
then while slots are free pull the globally oldest buffered message across
all source queues (FIFO within each queue; ties by source order). A pulled
job occupies a slot from pull until the job **fully resolves** - own service,
then parked through downstream calls and retry backoffs (worker blocks).
Job failures are terminal and invisible upstream: the producer was acked at
enqueue, the job is already removed from the queue, and there is no requeue -
downstream failures *are* retried with the worker’s timeout/retries, but a
final failure is silent loss (the tally’s `jobsFailed`). A job’s own
error roll likewise loses it without retry. Direct-pushed calls (no queue)
use normal slot/queue admission with the worker’s `queueLimit` (0 by default:
overflow sheds immediately).

**Connections.** Upstream is a queue (structural pull) or nothing - wiring a
queue *into* a worker or a worker *out of* a queue both register the pull
source. Downstream, the worker is a blocking caller like a server: slow
downstream pins worker slots and stalls the drain, growing the source queue.
Throughput ceiling = instances × capacity / job service time; parallelism
across queues is oldest-first, not round-robin.

**Faults.** Crash: in-service and parked jobs die (parked slots freed, no
retries on the lost thread); jobs still in source queues survive untouched.
Crash-instance eligible. Slow: jobs take longer, drain rate falls, queues
grow. Pause: pulling stops entirely; in-service jobs freeze mid-flight.

**Numbers on card.** Primary: utilisation %. Secondary: jobs done/s and
backlog waiting (source queues). Spark: utilisation.

**Inspector knobs:** Configuration - replicas, slots per instance, work
variation, random errors % (the job failure roll). Resources - typical latency
(job serviceMs) and replicas. There are no worker-specific timeout/retries
fields: its downstream calls use the global run options (mapped in
`topology.ts`), unlike Server, which exposes per-node Timeout/Retries.

**Verified by:** decoupling (producer success while drain lags), linear
scaling 1→8 instances, downstream-crash job loss invisibility.

## 10. Stream Broker

**Registry:** `stream-broker` → vendor `streambroker` · Messaging
**Preset:** 4 partitions, retention 2000 messages (total, split per partition),
1ms publish ack

**What it is.** A partitioned log with per-consumer-group delivery: producers
append once; each wired consumer group independently receives every message
(up to its own pace and retention).

**Mechanics.** Publishing is pass-through with a ~1ms ack; the message lands
on partition `key mod partitions` in a ring buffer. Delivery is push via
detached copies, event-driven on append and on each delivery’s resolution,
**one in-flight delivery per (group, partition)** - partitions are the
per-group parallelism ceiling (preset 4 ⇒ at most 4 concurrent deliveries per
consumer). Buildsys patch: consumers other than workers can have more concurrent deliveries
when their configured capacity exceeds the partition count, up to that capacity
and, for non-blocking consumers, their direct downstream capacity. A group’s cursor advances *before* emit; if the emit fails (cut
edge etc.) it rolls back and pumping stalls (lag grows). If a consumer falls
behind retention, the skipped messages are dropped for that group permanently
(counted as retention drops). Delivery failure is loss: the cursor is never
rolled back (with retries 0 the preset behavior is at-most-once per attempt;
raising broker retries breaks the 1-in-flight correlation upstream - the
vendored mechanics are only clean at retries 0). Changing partition count or
retention mid-run rebuilds the log empty - a deliberate destructive resize.
A new consumer group starts at the current head (misses history).

**Connections.** Upstream producers are acked at append (~1ms) regardless of
consumer speed. Downstream, each edge is an independent consumer group:
two workers wired from one broker each receive the full stream (fan-out),
paced by their own slots. Lag is summed per group; the card primary shows the
worst group’s lag. A slow consumer blocks only its own partition slots
(head-of-line per partition), not other groups.

**Faults.** Crash: publishes fail at the door; rings/cursors survive;
in-flight deliveries continue and can even pump further while crashed
(recovery may stall until the next publish/result). Slow: stretches publish
ack only - deliveries are paced by consumers, unaffected. Crash-instance:
refused (custom model).

**Numbers on card.** Primary: worst-group lag. Beside it: delivery rate (or
expired/retention-drop rate when drops are occurring) and publish rate.
Spark: lag. Per-group rates/lag are in snapshot stats for the inspector.

**Inspector knobs:** partitions, retention (queue limit, total messages),
publish ack cost. Latency/replicas in Resources do not apply.

**Verified by:** async delivery to workers, two-group fan-out.

## 11. Serverless Function

**Registry:** `serverless` → vendor `lambda` · Compute
**Preset:** 25ms warm service (cv 0.5), cold start +350ms, keep-warm 12s,
maxConcurrency 40, queue 0

**What it is.** Per-invocation execution on a platform-managed fleet:
no queue, a hard concurrency ceiling, and a cold-start tax on fresh instances.

**Mechanics.** Admission is behavior-managed: reap expired warm instances,
then if running ≥ `maxConcurrency` the invocation is **throttled instantly**
(no queue ever). Otherwise it reuses the most-recently-freed warm instance
(LIFO - older instances expire first, which is why keep-warm windows matter)
or pays `coldStartMs` extra service time. The instance returns to the warm
pool on *any* resolution - success, own error roll, downstream failure - so
even failed invocations warm the fleet. It blocks on downstream: downstream
latency, retries, and backoff all count against concurrency (“still billed”).
Utilisation reported is concurrency, waiting-on-downstream included.

**Connections.** Upstream callers see throttling as instant `throttled`
failures past 40 concurrent (preset) - the ceiling is concurrency, not rate:
throughput ceiling = maxConcurrency / service time (40 / 25ms ≈ 1600 rps warm,
far less while cold). Downstream is ordinary fan-out. There is no queue to
absorb bursts: a spike either fits concurrency or fails.

**Faults.** Crash: arrivals fail before warm/throttle accounting; in-flight
invocations fail at completion; the warm pool survives (entries expire by
clock). Slow: stretches (drawn + cold-start) - cold invocations stretch most.
Pause: arrivals park untouched (no warm instance consumed, no throttle count)
until resume.

**Numbers on card.** Primary: cold-start share %. Beside it: running /
maxConcurrency, and refused rate when throttling (else warm-idle count).
Spark: cold-start share.

**Inspector knobs:** cold start ms, keep-warm ms, max concurrency, work
variation, random errors %. Service time via Resources latency. `capacity`
is unused for lambda.

**Verified by:** cold-start tail (p99 ≫ p50 on a short run), concurrency
ceiling math (200ms service ⇒ ~200 rps cap, throttling beyond).

## 12. Object Storage

**Registry:** `object-storage` → vendor `objectstore` · Storage
**Preset:** 64 slots, 90ms service (cv 0.4), queue 1024, per-prefix 150 rps

**What it is.** An S3-shaped blob store: a wide, slow pool whose real limit
is per-prefix throttling, not total capacity.

**Mechanics.** Admission runs the per-prefix token bucket *before* the slot
check: the keyspace folds onto 8 prefixes; each prefix is a continuous token
bucket refilling at `prefixRps`, capped at exactly one second’s rate (burst =
rate). Bucket empty ⇒ instant `throttled` refusal (the S3 SlowDown), zero
queueing, zero RNG. A token is spent at admission even if the request then
sheds on a full engine queue. There is no instance model - `instances`
multiplies slots mechanically if hand-set, but nothing scales it; and the
bucket state survives crashes (refills across downtime up to the cap).

**Connections.** Upstream callers see flat ~90ms service when admitted;
throughput ceiling is the lesser of slots (64/90ms ≈ 711 rps) and prefixes
(8 × 150 = 1200 rps aggregate, but only ~150 rps per hot prefix). The lesson
the component teaches: scale by spreading keys or splitting stores behind a
load balancer (each store has its own buckets), not by widening one store.
Skewed keys (client key spread) concentrate load on one prefix and throttle
while the store idles.

**Faults.** Crash: queued requests die instantly with the engine queue
(unlike self-managed pools, this kind uses engine admission); buckets survive.
Slow: service stretches, slots saturate, engine queue sheds - bucket refill
is clock-based and unaffected. Crash-instance: refused.

**Numbers on card.** Primary: utilisation %. Beside it: p99, and refused
(slowdown) rate when throttling instead of waiting count. Spark: slowdown
rate when throttling, else utilisation. Stats expose `slowdownRate`.

**Inspector knobs:** per-prefix rate, slots, work variation, queue limit,
random errors %. Service time via Resources latency.

**Verified by:** prefix throttling at 3000 rps offered (throttled ≫ 0 with
success bounded by the slot ceiling), hot-key skew vs even spread, two-store
split behind an LB raising success under skew.

## 13. API Gateway

**Registry:** `api-gateway` → vendor `apigateway` · Networking
**Preset:** 64 slots, 2ms service, queue 256, token bucket 300 rps / burst 300,
bad-auth rate 1%

**What it is.** A front door with three sequential gates - token bucket,
auth roll, real slots - then single-backend routing. Order matters: tokens
are spent *before* auth, so bad-credential requests burn bucket tokens.

**Mechanics.** Admission: refill bucket (continuous, starts full) → empty ⇒
`throttled`; spend token → auth roll (only drawn when `authFailRate > 0`) ⇒
`unauthorized`; pass ⇒ real slot/queue service (2ms own work, shed when the
queue fills). It does not block on downstream. Forwarding is exactly one
edge via least-loaded/weighted selection (same picker as the LB, including
crash exclusion). Its timeout/retries govern that one call; retries re-send
the same backend without re-bucketing or re-authing.

**Connections.** Upstream: hard rate ceiling (300 rps sustained preset) plus
~1% instant auth failures, both visible as client failures before any backend
is touched. Downstream: behaves like an LB - one backend per request - so a
dead backend is routed around when alternatives exist. Sizing lesson: the
bucket, not the 64 slots, is the preset ceiling; raise `rateLimitRps` (inspector)
or accept throttling past 300 rps.

**Faults.** Crash: arrivals refused before bucket/auth (no tokens spent,
bucket survives and refills across downtime). Crash-instance eligible. Slow:
stretches the 2ms own service into queueing/shedding. Pause: arrivals park;
bucket/auth deferred until resume, refill catches up to cap.

**Numbers on card.** Primary: admitted/s. Secondary: refused/s (throttled)
and bad-auth/s. Spark: admitted rate. Footer p95 is end-to-end (includes
backend time).

**Inspector knobs:** allowed rate, burst allowance, bad-auth %, slots,
queue limit. Replicas/latency via Resources.

**Verified by:** ~1% unauthorized at low load, throttling beyond 300 rps at
1000 rps offered, cache-aside system scenario.

## 14. Rate Limiter

**Registry:** `rate-limiter` → vendor `ratelimiter` · Reliability
**Preset:** 100 rps sustained, burst 100 (registry defaults match)

**What it is.** A pure doorman: a continuous token bucket with no slots, no
queue, and no service time. Refusing costs nothing and happens instantly.

**Mechanics.** Refill is timestamp-based (`tokens += elapsed × rate`, capped
at burst) - admissions over any window are exactly rate×time regardless of
frame cadence. Bucket starts full. Empty ⇒ `throttled` at 0ms; the request
never reaches downstream, never queues, never draws service time. Admitted ⇒
pass-through (zero-service dispatch; a raised `serviceMs` would briefly hold
a slot, but the preset is 0). Tokens are spent at admission and never
refunded on downstream failure; `rateLimitRps ≤ 0` disables limiting entirely.
Retries issued by this node (its own retry config) re-send downstream without
re-spending a token or re-checking the bucket.

**Connections.** Upstream callers see a clean ceiling: at most
`rateLimitRps` sustained per second plus one burst, everything above fails
fast as `throttled` - which is precisely how it protects a downstream tier:
the protected service only ever sees admitted traffic (its shed/timeout
failures collapse; failures move to the limiter). Downstream of an LB it
limits aggregate admitted rate; per-caller fairness is not modeled.

**Faults.** Crash: arrivals fail `crashed` before the bucket runs (no tokens
spent or counted); bucket state survives and refills across downtime up to
the cap on heal. Slow: no effect at default serviceMs 0 (nothing to stretch;
refill is clock-based). Pause: not offered.

**Numbers on card.** Primary: refused/s. Secondary: admitted/s and current
tokens. Spark: throttled rate.

**Inspector knobs:** allowed rate, burst allowance.

**Verified by:** admission ≈ rate×time + burst in a short window, protected-
service scenario (backend sees only admitted traffic).

## 15. Circuit Breaker

**Registry:** `circuit-breaker` → vendor `breaker` · Reliability
**Preset:** trip when >50% of downstream calls fail over a 5s window
(minimum 5 samples), open 3s, 3 half-open probes (registry defaults match)

**What it is.** A pass-through gate that watches its downstream’s outcomes
and, when they are mostly failing, stops calling entirely for a cooldown -
failing fast instead - then probes cautiously before closing again.

**Mechanics.** Three phases, evaluated lazily at admission against simulated
time:

- **Closed:** pass everything (zero service). Every downstream *attempt*
  (retries included, reported before the retry decision) is recorded into a
  10-bucket rolling window. Trip condition: at least 5 samples in window
  **and** error fraction strictly above threshold ⇒ open, window cleared.
- **Open:** reject instantly as `rejected` - no downstream call is made at
  all. This zero-traffic window is what lets an overwhelmed dependency drain
  and recover.
- **Half-open** (after open duration): admit exactly `halfOpenProbes`
  requests; all other traffic still rejected. One failed probe ⇒ straight
  back to open for a full duration. All probes succeed ⇒ closed, window
  cleared.

Phase readouts are projected (an open breaker past its duration already
reads half-open). The breaker’s own timeout/retries are the caller config
for its downstream calls; note a failed attempt re-opens the breaker even if
a configured retry later succeeds.

**Connections.** Upstream callers get fast failures instead of slow timeouts
during an outage - and, crucially, the downstream stops receiving attempts,
so retries from *above* the breaker cannot hammer a dead tier: attempts at
the protected dependency collapse to near zero while open (verified: guarded
chain wastes <50% of the attempts of the unguarded retrying chain).
Downstream it is transparent while closed. Wiring: breaker → service → db
is the canonical shape (the breaker observes the service’s outcomes, which
include db failures propagated up). A breaker directly in front of a slow
dependency trips on the *wrapped service’s* timeouts, because the timeout
that matters is the immediate caller’s.

**Faults.** Crash: arrivals fail `crashed` before admission (phase/probes not
advanced); phase and window survive in ext state; calls dispatched before the
crash still report outcomes. Slow on the breaker itself: no effect at
serviceMs 0 - trips and timers are timestamp-based. Crash-instance refused.

**Numbers on card.** Primary: circuit state word (`closed` / `OPEN` /
`probing`). Beside it: downstream-fails % over the window, and refused rate
while open (else trip count). Spark: window error rate. Stats expose trips
and open-remaining time.

**Inspector knobs:** error threshold %, window s, open duration s, half-open
probes.

**Verified by:** fast-fail rejection against a crashed downstream, recovery
after heal (with a 1s cooldown configured), trip-on-timeouts against a slow
database, attempt-bounding vs an unguarded retrying caller.

---

## 16. Applied AI components - implementation specification

This section is the build-ready spec for the applied-AI component family,
derived from [`reports/Applied AI components and learning.md`](../reports/Applied%20AI%20components%20and%20learning.md)
(full research notes in `research_notes/Applied AI components and learning/`).
Implemented 2026-12-12: the §16 kinds, aliases, inference knobs, review queue, fine-tuning, fan-out helper, and preset documents in `src/lib/ai-presets.ts` are in the tree. Shadow traffic, KV-router scoring, and GraphRAG-global remain blocked (§16.18.4).

Where §1–15 describe shipped behavior, this section says exactly what to add,
in code, in what order - registry entries, vendor kinds, config fields,
formulas, readouts, and acceptance tests. The sequenced, copy-paste task
list for building it (one component per task, dependency-ordered, numbers
recomputed) is [`FINAL_AI_IMPLEMENTATION_PLAN.md`](./FINAL_AI_IMPLEMENTATION_PLAN.md); this
section is the specification those tasks implement.
Status labels used throughout:
**measured** (primary source), **derived** (arithmetic from cited specs -
teach as rule-of-thumb), **assumption** (a stated starting value, no source),
**unmeasured** (no source retrieved; the control ships labelled and must not
present a fake constant).

**Ground rules (inherited, non-negotiable).** Numbers come only from the
engine snapshot/tally - no Buildsys-side adjustments after the fact. New
behavior lives in vendor behaviour modules, deterministic, config-driven,
config read live, classification rolls drawn unconditionally at admission.
Every absolute hardware/price number is a slider carrying a source-and-date
inspector hint; durable teaching constants are formulas and relative effects
against named baselines. The catalog already contains two AI-adjacent
entries - `vector-database` → vendor `vectordb` (RAG Pipeline) and
`search-index` → vendor `searchindex` - so Vector DB Phase 2 is knobs +
learning, not a new component.

### 16.1 How to add a kind (touchpoint checklist)

For each **new vendor kind**, all of these, in this order:

1. `src/vendor/sim/sim/types.ts` - add the name to `NodeKind`;
   add its fields to `NodeConfig`; add any new readout stats as optional
   fields on `NodeStats` (optional so snapshots stay byte-compatible).
2. `src/vendor/sim/sim/presets.ts` - `defaultConfig` case +
   `DEFAULT_LABEL` entry. Preset comments cite the source of every default.
3. New or existing behaviour module - one `ComponentBehaviour` object per
   kind (`src/vendor/sim/sim/behaviour-ai.ts` for this family),
   registered via `ALL.push(...AI_BEHAVIOURS)` in `behaviour.ts`.
   `behaviour-ai.ts` is an Buildsys-added vendor file: record it in the
   vendor-patch inventory in [`SIMULATION.md`](./SIMULATION.md) and a
   `docs/DECISIONS.md` entry when it lands. Engine (`engine.ts`) is not edited.
4. `src/vendor/sim/components/Canvas.tsx` - `readoutFor` case
   (the switch is exhaustive; TypeScript refuses to compile until added).
   Plus `src/vendor/sim/components/nodeVisuals.ts` - icon, display
   name, and kind-label entries (these feed the canvas `Glyph` chip;
   identity on canvas is glyph + kind label, never color).
5. `src/lib/registry.ts` - entry `{ type, name, category, icon,
   description, configSchema, defaultConfig, learning }`; new categories
   already exist (`AI Inference / RAG Pipeline / AI Training & RL / AI Safety & Evals`, `Observability` in
   `registryCategories`), no domain change needed.
6. `src/lib/sim/topology.ts` - `OUR_TO_THEIRS` entry + a per-kind mapping
   block converting inspector units to vendor units (precedent: breaker
   `%`/seconds block). Add to `LATENCY_KINDS` only if the Resources
   "Typical latency" field should drive `serviceMs`.
7. `src/features/workspace/Workspace.tsx` - `ConfigFields` branch for the
   kind (generic-schema kinds dispatch on vendor kind) and, for any new
   icon string, the lucide import + `ICONS` map entry.
8. If a new stat shows in the batch "Last simulation" line, plumb it
   through `src/lib/sim/engine.ts` tally aggregation; snapshot-only stats
   ride `decorateStats` like the breaker's.
9. Tests in `src/lib/sim/behaviour.test.ts` (scenarios per §16.18) and
   pure-function unit tests (Phase 0).

**Alias kinds** (ai-gateway, orchestrator, tool-executor, semantic-cache)
skip steps 1–4: they reuse an existing vendor kind through a second
registry type in `OUR_TO_THEIRS`. Reverse mapping (`THEIRS_TO_OURS`, used
for imported vendor topologies) resolves to the first type - acceptable,
since Buildsys documents always carry their own `registryType`.

### 16.2 Decision summary

| Canvas block | Registry type | Vendor kind | New behaviour? | Phase |
|---|---|---|---|---|
| Inference Service | `inference-service` | `inference` | **New** `behaviour-ai.ts` | 1 |
| Embedding Model | `embedding-model` | `embedding` | **New** (serve + surcharge) | 2 |
| Vector DB / Index | `vector-database` (exists) | `vectordb` (exists) | No - knobs + learning | 2 |
| Hybrid Retriever | `retriever` | `retriever` | **New** (serve, forwards downstream) | 2 |
| Reranker | `reranker` | `reranker` | **New** (serve + surcharge) | 2 |
| Ingestion Pipeline | - none; composed pattern | Queue + Worker + Embedding + Vector DB (all exist/new) | No | 2 (scenario) |
| AI Gateway | `ai-gateway` | `apigateway` alias | No (Phase 4: optional new `aigateway` kind) | 1 |
| Guardrails | `guardrails` | `guardrail` | **New** (passthru gate) | 1 |
| Evaluator / Evals | `evals` | `evals` | **New** (sampled scorer) | 1 |
| Observability | `observability` | `observability` | **New** (passthru tap) | 1 |
| Orchestrator | `orchestrator` | `service` alias | No | 4 |
| Tool Executor | `tool-executor` | `worker` alias | No | 4 |
| Prompt/KV cache | fields on Inference | - | No kind (toggle, Phase 3) | 3 |
| Semantic Cache | `semantic-cache` | `cache` alias | No | 5 (advanced) |
| Fine-tuning Pipeline, Feature Store | - deferred | - | No entry until advanced module | 5+ |

### 16.3 Phase 0 - measurement substrate (build before any block)

New pure module `src/vendor/sim/sim/ai-math.ts`, unit-tested in
`src/lib/sim/ai-math.test.ts`. No engine involvement; every later kind
imports from it.

- `MODEL_CARDS`: `{ id, paramsB, layers, kvHeads, headDim }` -
  `llama31-8b` (8, 32, 8, 128), `llama31-70b` (70, 80, 8, 128),
  `llama2-7b` (7, 32, 32, 128). HF's published 405B KV row is ~2× the
  formula value; teach the formula, do not encode the row.
- `PRECISION_BYTES`: fp16 2, fp8 1, int4 0.5 bytes/weight.
  `weightBytes(card, precision) = paramsB × 1e9 × bytes` - exact.
- `kvBytesPerToken(card, kvElemBytes = 2) = 2 × layers × kvHeads × headDim × kvElemBytes`
  - exact arithmetic. Worked: 8B GQA 131,072 B/token (0.125 MiB),
  70B 327,680 B/token (0.3125 MiB), 7B MHA 524,288 B/token (0.5 MiB).
- `GPU_TIERS`: `{ id, bandwidthGBs, flopsByPrecision }` -
  A100 {2039, fp16 312 TF dense, int8 624}, H100 {3350, fp16 989.5 TF dense,
  fp8 1979 TF dense} (**measured** published ceilings, NVIDIA).
- `prefillSeconds(card, promptTokens, tier, precision, mfu)` =
  `2 × params × promptTokens / (mfu × peakFlops)` **[derived]**;
  `mfu` default 0.4, exposed as an assumption knob.
  Worked: 8B / 4k tokens / H100 fp16 / 0.4 ≈ 0.17 s **[derived]**.
- `decodeStepSeconds(card, precision, tier, batchTokens, kvReadBytes)` =
  `max(weightBytes/BW, 2 × params × batchTokens / (mfu × peakFlops)) + kvReadBytes/BW`
  **[derived]**. Batch-1 anchors: 8B fp16 ≈ 127 tok/s on A100, 209 on H100;
  70B fp8 ≈ 48 tok/s H100 roofline vs **51.14 tok/s measured** on 1×H200
  (NVIDIA TensorRT-LLM) - label both numbers wherever shown.
- `maxSequences(kvPoolBytes, kvBytesPerToken, contextTokens)` =
  `floor(pool / (bytesPerToken × context))`. Worked (60 GiB pool, 8B):
  4k → ~120 sequences, 32k → ~15, 128k → ~3. The single most teachable
  number in the family: context length divides concurrency.
- Cost: `costUsd(inTok, outTok, inPricePer1M, outPricePer1M)` (arithmetic);
  `gpuCostPer1M(gpuHourUsd, sustainedTokS) = gpuHourUsd × 1e6 / (3600 × tokS)`.
  Only citable snapshot: GPT-OSS-120B ≈ $0.09/1M tok on H100 vs $0.02 on
  B200 (SemiAnalysis InferenceX, Apr 2026) and CS336 B200 $4.99–7.49/hr
  (Mar 2026) - encode as labelled example snapshots in inspector hints,
  never as defaults. Price sliders default **0 = unpriced**.
- Results plumbing: inference stats (`ttftMeanMs`, `tpotMeanMs`,
  out-token rate) must reach both the live snapshot and the batch tally;
  TTFT/TPOT are never collapsed into one "latency" anywhere in UI.

### 16.4 Inference Service (`inference-service` → new kind `inference`)

The one block every app has. Two modes share one kind, config, stats, and
readout; they differ only in how duration is computed.

**Config** (inspector → `NodeConfig`; vendor preset in parentheses):
`mode` select hosted|selfHosted (selfHosted); `modelCard` select (8b);
`precision` select fp16|fp8|int4 (fp16); `gpuTier` select a100|h100 (h100);
`promptTokens` tokens/req (1000); `outputTokens` tokens/req (500);
`kvPoolGiB` GiB (60); `maxBatchSeqs` 0 = KV-only limit (0);
`mfuPct` % (40, hint: assumption, measure yours);
`speculativeDraft` select off|1b|3b|8b (off), factors {1, 3.55, 3.16, 2.63}
- **measured** at batch 1 on 70B fp8/H200, hint must say "batch-1 gain;
shrinks when compute-saturated";
`chunkedPrefillTokens` 0 = off (Phase B); `prefixCacheHitPct` (Phase 3, §16.11);
`inputPricePer1M` / `outputPricePer1M` USD (0 = unpriced);
`gpuHourUsd` (0); `hostedLatencyMs` - hosted-mode base service time,
preset 800 with hint "placeholder - set from your provider's TTFT table
(not yet sourced)"; common knobs via Resources (latency, replicas=instances).

**Behaviour - Phase A (formula duration, ships first).** Self-managed ext
pool exactly like `db`/`lambda` (`pump: 'none'`, own FIFO, `serveWithin`
drains; crash semantics inherit §0: queued work drips, see §6 faults).
Traits: `blocksOnDownstream: false`, `servesRequests: true`,
`instanceModel: 'custom'` (one scheduler per GPU instance; no
crash-instance). `onAdmit` (self-hosted): reserve
`kvNeed = (promptTokens + outputTokens) × kvBytesPerToken` (conservative
full-length reservation - stated simplification) and one batch slot;
admit iff `activeKv + kvNeed ≤ kvPoolBytes × instances` and
`activeSeqs < maxBatchSeqs` (when >0), else enqueue (shed at
`queueLimit`, preset 256). At service start compute, with the batch
*frozen at start* (Phase A limitation, stated in the inspector):
`prefillMs = prefillSeconds(...) × 1000 × (1 − prefixCacheHit)`;
`tpotMs = decodeStepSeconds(batchTokens = activeSeqs, kvRead ≈ activeSeqs × promptTokens × kvBytesPerToken)`
- the step duration itself (every active sequence gets one token per step,
so TPOT is the step time, never divided by batch; batch enters through the
compute term) - divided by the speculative factor; book
`ctx.addServiceDelay(req, prefillMs + outputTokens × tpotMs)` over a
preset `serviceMs: 0` (so `serveWithin`'s gamma draw is 0 and the computed
duration is the whole service; `slow` fault stretches it per §0).
Hosted mode: same pool, no KV/batch limits, duration = gamma draw on
`hostedLatencyMs` (preset `serviceMs` carries it; `serviceCv` 0.6).
Drain: release KV/slot, book counters `ttftMs` (= prefillMs, or
hostedLatencyMs in hosted mode), `outTokens`, `inTokens`, queue wait.

**Behaviour - Phase B (step scheduler, replaces duration math).**
`serveWithin` is retired in favour of an ext scheduler woken by
`ctx.wakeAfter(t_step)`: each step advances chunked prefills
(`chunkedPrefillTokens` cap, 0 = whole prompt) and one decode token per
active sequence; TTFT booked at first token, `tpot` from step intervals
while decoding; sequences finish at `outputTokens`, freeing KV/slot and
admitting from the queue. `t_step` is the §16.3 formula with
`tokens_this_step` = prefill chunk + decode tokens (+ draft tokens).
This is the only piece of genuinely new engine-facing code in the family
(`onWake` + `wakeAfter` already exist for bulkhead waiters); everything
else in Phase A is reused unchanged.

**Numbers to encode.** KV waste 60–80% → <4% with paging (**measured**,
vLLM; headline "24×" is vs naïve HF generation - inspector note teaches
baselines); weight memory 2/1/0.5 B/param exact (8B = 16/8/4 GB;
70B = 140/70/35 GB, fp8 is what fits 70B on one 80 GB GPU); batching knee
emerges from the step formula, never a hand-tuned curve.

**Connections/faults.** Terminal by default; upstream blocking kinds
(service/worker) hold slots for TTFT + full decode, so inference latency
propagates as slot pressure exactly like a slow db (§3). Crash: ext queue
drips and fails at completion (§0); KV reservation releases at drain -
a crashed inference node therefore frees its pool only as in-flight
requests drain, which the card's KV meter shows honestly. Pause standard.

**Readout.** Primary: mean TPOT ms ("per token"); beside it mean TTFT ms
and aggregate output tok/s. Spark: TPOT. Meter/load: KV occupancy
(`load() = activeKv / poolBytes`) - the KV cliff must be visible before
failures start. Stats also expose in/out token rates and cost rate
(prices × tokens; 0 when unpriced).

**Learning seed.** "Tokens/sec without batch, hardware, and TTFT/TPOT
split is meaningless." + worked 60 GiB example above.

**Acceptance tests.** Batch-1 8B fp16/H100 TPOT ≈ 4.8 ms (16 GB ÷ 3350 GB/s)
±15%; 70B fp8/H100 TPOT in 18–24 ms band (measured class ~19.6 ms);
KV cliff: 60 GiB pool, 8B, 4096-token prompts admits 120, 121st waits;
at 131072-token prompts admits 3; prefill 8B/4k/H100 ≈ 0.17 s ±20% at
MFU 0.4 (queue wait excluded); int4 TPOT ≈ fp8 TPOT ÷ 2 at batch 1;
speculative 1b at batch 1 ≈ 3.55× ÷ TPOT of no-draft (±10%, Phase A);
hosted mode ignores KV limits entirely.

### 16.5 Embedding Model (`embedding-model` → new kind `embedding`, Phase 2)

**Config:** `tokensPerRequest` (500, hint "query ≈ tens, chunk ≈ 500");
`msPerToken` (0.01, hint: **assumption/unmeasured** - no published p95);
`dims` select 384|768|1024|1536|3072 (1536);
`pricePer1M` USD (0.02 - OpenAI text-embedding-3-small **measured** list;
hint names it + Voyager range $0.02–0.12); Resources latency does **not**
apply (exclude from `LATENCY_KINDS`), `serviceCv` preset 0.5.

**Behaviour:** engine `serve` (preset capacity 32, queue 256). `onAdmit`:
`addServiceDelay(tokensPerRequest × msPerToken)`, return `'serve'`.
One unconditional classification draw is *not* needed (no roll).
`onServiceComplete` books `tokens += tokensPerRequest` counter (survivors
only, per §0). `decorateStats`: `tokenRate`, `costRateUsd = tokenRate × pricePer1M / 1e6`.
Non-blocking, terminal unless wired onward (Ingestion, §16.9).

**Readout.** Primary: throughput ("embedded"); beside it token rate and
cost $/s. Spark: throughput. **Learning seed:** dimension is a price -
1536-dim float32 ≈ 6,144 B/vector ≈ 61 GB per 10M vectors (**arithmetic**).
**Tests:** doubling `tokensPerRequest` doubles mean service time;
cost rate at 1M tok/s × $0.02 = $0.02/s.

### 16.6 Vector DB / Index (existing `vector-database` → `vectordb`, Phase 2)

No new behaviour. Add only: registry learning upgrade (below),
`ConfigFields` vectordb branch, topology mapping block.

**Config (new):** `indexSizeK` vectors in thousands (preset 1000,
range 1–100000); `recallTargetPct` (90, range 50–99 → vendor
`recallTarget` clamped ≤0.99 in topology); `vectorDims` (1536, select as
§16.5); `quantizationTier` select float32|scalar8|binary (float32) -
**display-only**: compression 1× / 4× / 32× (**vendor claims**, Qdrant)
shown as a computed memory stat, no latency effect claimed.
**Topology:** `if (kind === "vectordb")` mapping for the four fields.

**Behaviour (unchanged):** mean query cost
`serviceMs × log2(2 + indexSizeK) / (1 − recallTarget)` - corpus growth
logarithmic, recall hyperbolic (0.9 → 10×, 0.99 → 100× at the clamp).
Preset: 0.5 ms × ~10 × 10 ≈ 50 ms at 1M vectors, 16 slots ≈ 320 rps.
Memory stat computed in the Buildsys tally adapter from config
(`indexSizeK×1000 × dims × 4B × tierFactor`) - deliberately **not** a
vendor patch to `behaviour-store.ts`.

**Learning gate (inspector, verbatim intent):** "Below ~200,000 tokens
of knowledge, in-prompt context + prompt caching usually beats building
this at all. At small scale, pgvector in Postgres is the honest default."
Recall-vs-`ef` taught as measure-on-your-corpus; no p95 constants.

**Tests:** recall 0.99 vs 0.90 → query cost ×10 (±5%);
`indexSizeK` 1000→100000 → cost ×log2(100002)/log2(1002) ≈ 1.67.

### 16.7 Hybrid Retriever (`retriever` → new kind `retriever`, Phase 2)

**Config:** `mode` select dense|hybrid (hybrid);
`contextualEmbeddings` select on|off (on);
`baseFailurePct` (5.7 - Anthropic setup, hint says so);
`denseQueryMs` (50, hint: derived from vectordb preset at 1M/0.9);
`bm25QueryMs` (5, **assumption**); `fusionMs` (1, **assumption**).

**Behaviour:** engine `serve` (capacity 64, queue 512, `serviceMs` 0).
`onAdmit`: `addServiceDelay(denseQueryMs + (hybrid ? bm25QueryMs : 0) + fusionMs)`,
return `'serve'`. **`route: () => 'none'`** - downstream wires to a Vector
DB / Search Index are topology annotation, not calls (calling both would
double-count latency and fail joins on either side's outage; the latency
model above *is* the two searches). `decorateStats` publishes
`modelledFailurePct = baseFailurePct × (contextual ? 3.7/5.7 : 1) × (hybrid ? 2.9/3.7 : 1)`
- factors are the **measured** Anthropic ladder, encode as named constants
with the source in a comment. Non-blocking.

**Readout.** Primary: modelled failure % ("fail est"); beside it
throughput and waiting. Spark: failure %. **Learning seed:** "Embeddings
miss exact-match (codes, IDs, names). BM25 is not optional garnish."
**Tests:** flags ladder exactly 5.7 / 3.7 / 2.9; hybrid mean service =
dense + bm25 + fusion (±10%).

### 16.8 Reranker (`reranker` → new kind `reranker`, Phase 2)

**Config:** `candidates` (150); `keepTopK` (20 - display/stat only in
Phase 2, no engine effect until a chaining-aware stat exists);
`tokensPerPair` (500, hint: query + document, **assumption**);
`msPerToken` (0.002, hint: **unmeasured** - no sourced ms/pair exists;
set from your benchmark); `pricePer1M` (0.05 - Voyage rerank-3 **measured**
list); `inputFailurePct` (2.9, hint: from Retriever Anthropic ladder);
`rerankFactor` (0.655 = 1.9/2.9 - **measured** ratio, exposed not buried).

**Behaviour:** engine `serve` (capacity 16, queue 128). `onAdmit`:
`addServiceDelay(candidates × tokensPerPair × msPerToken)`, `'serve'`.
`decorateStats`: mean ms from the served-ms counter (graphdb pattern),
`costRateUsd = throughput × candidates × tokensPerPair × pricePer1M / 1e6`
(≈ $0.00375/query at defaults - $0.0025 at 100 candidates - **arithmetic** on a measured price),
`modelledFailurePct = inputFailurePct × rerankFactor`. Forwards
downstream like the Retriever (amended 2026-12-18, human-confirmed: was
`route: 'none'`, so the model after it was never called). Non-blocking.

**Readout.** Primary: mean ms per query; beside it candidates and scored/s.
Spark: mean ms. **Learning seed:** "The reranker buys the last point of
failure reduction (2.9% → 1.9%) and bills per candidate token for it."
**Tests:** doubling candidates doubles mean service (±10%);
modelled failure 2.9 × 0.655 ≈ 1.9.

### 16.9 Ingestion Pipeline (composed pattern, Phase 2 - no new kind)

Do not add a registry entry in Phase 2. Teach it as wiring:
`Cron/Queue → Worker → (Inference for contextualize) → Embedding → Vector DB`,
shipped as an example scenario. The knobs already exist: chunk job time =
Worker `serviceMs`; contextualization on/off = Inference wired in the
chain, priced at ≈ $1.02 per 1M document tokens (**measured** setup,
Anthropic assumptions - hint text on the scenario, chunk context
≈50–100 tokens); freshness = Vector DB has no lag model today (known gap,
state it; Search Index `indexLagMs` is the existing lag teacher).
Reconsider a dedicated kind only if scenario telemetry proves insufficient.

### 16.10 AI Gateway (`ai-gateway` → `apigateway` alias, Phase 1)

Registry entry only: learning text (model routing, fallbacks, spend caps),
icon `Route` (add lucide import + `ICONS` entry, §16.1 step 7).
`ConfigFields` apigateway branch and topology apigateway block apply
unchanged (rateLimitRps/burst/slots/queue). Model-tier routing is taught
by wiring two Inference nodes downstream and setting **edge weights** =
difficulty split (the `route: 'one'` picker is weighted-random when
weights differ - document that easy/hard classification is represented by
the split, not modelled per-request). The saturation knee is the lesson:
token-bucket + slots behave like §13, with the LiteLLM pod data in the
learning note (p99 overhead 47 ms @100 RPS/pod → 651 ms @200, **measured**
mock backend - teach the knee, not the absolute).
**Phase 4 (only if needed):** new `aigateway` kind - per-edge token
buckets in ext + fallback to the *next* edge on failure. Engine retries
re-send the same edge, so fallback must be behaviour-level re-dispatch
(precedent: bulkhead waiters + `resumeAdmission`). Do not build before
Phase 4; the alias carries Phase 1 teaching truthfully.
**Test (Phase 1):** weights 80/20 across two inference nodes split
downstream throughput ≈ 80/20 (±10%) at low load.

### 16.11 Prompt/KV cache toggle (Phase 3 - Inference fields, not a block)

Fields on Inference (§16.4): `prefixCacheHitPct` (0), `cacheTtlSec` (300),
`cacheReadMultiplier` (0.1), `cacheWriteMultiplier` (1.25),
`minCacheableTokens` (0, hint: provider minimum, **unmeasured** here).
Multipliers/TTL are Anthropic prompt-caching **list mechanics** (reads
0.1×, 5-min writes 1.25×, 1-hour 2×; OpenAI "up to 95%" cached-input
discount) - hint must name the provider; break-even after one reuse is
arithmetic from them. Effect: prefill term × `(1 − hit)` in duration
(self-hosted) and input-token repricing in cost in both modes (amended
2026-12-18: hosted mode was skipped). A prompt below `minCacheableTokens`
never hits. Context-stuffing scenario (same phase): Inference with
large `promptTokens` + a Search-Index-free chain; behaviour effect is
purely linear prefill cost + KV pressure - the U-shaped mid-context
recall degradation (**measured**, 2023-era models) is learning-note text
only, never a silent latency fudge. PagedAttention waste (60–80% → <4%)
is likewise note + ladder text on the KV pool knob.

### 16.12 Guardrails (`guardrails` → new kind `guardrail`, Phase 1)

Input screen and output check are the same kind placed twice on the
canvas; the responding model never polices itself.

**Config:** `attackSharePct` (1, hint: **assumption** - your traffic's
abuse share); `detectionPct` (95, hint: **assumption**);
`falsePositivePct` (4.0 - Llama Guard 3 English-response FPR 0.040
**measured**; hint cites the other surfaces 0.174 search / 0.125 code);
screen latency = passthru `serviceMs` preset 0, hint: "**unmeasured** -
no sourced guardrail latency; set from your provider".

**Behaviour:** ratelimiter/breaker pattern - traits `servesRequests:
false`, `pump: 'none'`, `observesOutcome: false`, `route` default `'all'`.
`onAdmit` draws **two unconditional rolls** (`attackRoll`, `outcomeRoll` -
always both, determinism §0): malicious iff `attackRoll < attackShare`;
blocked iff malicious ∧ `outcomeRoll < detection` → `reject(...,'rejected')`
(reuse the existing reason; blocked-vs-FP distinction lives in counters,
no `FailureReason` union change); false positive iff benign ∧
`outcomeRoll < fpr` → also rejected, counted separately. Else admitted++,
`'passthru'`. Counters: `admitted`, `blocked`, `falsePositive`, `benignPassed`.
`decorateStats`: `fprMeasured = falsePositive / max(1, falsePositive + benignPassed)`,
`reviewQueueRate = falsePositiveRate` (the sizing number: FPR × traffic).
Crash: arrivals fail `crashed` before rolls, like §14.

**Readout.** Primary: blocked/s; beside it measured FPR % and passed/s.
Spark: blocked rate. Health danger while FPs dominate (pattern: ratelimiter).
**Learning seed:** "The false-positive rate, not latency, sizes your
human-review queue." **Tests:** attackShare 100 + detection 100 → all
blocked, downstream untouched; attackShare 0 + FPR 100 (pct) → all benign
blocked as FP; measured FPR ≈ knob ±2pp at 10k requests.

### 16.13 Evals (`evals` → new kind `evals`, Phase 1)

**Config:** `sampleRatePct` (10); `tokensPerEval` (1000, **assumption**);
`judgeMsPerEval` (0 surcharge preset via `serviceMs` 0 + admit surcharge,
hint **unmeasured**); `judgePricePer1M` (8 - Pinecone eval list price
$8 in / $15 out **measured**; single blended knob with the pair in hint).

**Behaviour:** engine `serve` with wide preset (capacity 256, queue 256)
so sampling cost never becomes the bottleneck being taught. `onAdmit`:
one unconditional roll; sampled iff `roll < sampleRate` →
`addServiceDelay(judgeMsPerEval)`, book `scored` counter, `'serve'`
otherwise too (slot released pre-downstream like db). `decorateStats`:
`scoredRate`, `costRateUsd = scoredRate × tokensPerEval × judgePricePer1M / 1e6`
(eval tokens bill at full price - the lesson). Limitation, stated in
learning text: inline scoring is modelled as delay + cost on sampled
requests; true offline evals are the Cron → Queue → Worker → Inference
pattern (§16.9 style), evaluator–optimizer loops ≥2× calls per task.
Crash/pause standard serve semantics.

**Readout.** Primary: scored/s; beside it sampled % and eval $/s.
Spark: scored rate. **Tests:** sampleRate 10 at 1000 rps → scored ≈100/s
±5%; 0% → zero added delay.

### 16.14 Observability (`observability` → new kind `observability`, Phase 1)

**Config:** `sampleRatePct` (100); overhead = engine-serve surcharge like
Evals, preset `serviceMs` 0, hint: "logging-callback overhead measured
≈0 on a mock backend (LiteLLM) - set from your trace pipeline".

**Behaviour:** identical structure to Evals (§16.13) with
`traces` counter and `traceRate` stat; wide preset capacity 4096.
OpenTelemetry GenAI attribute names go in learning text, not code.
**Readout.** Primary: traces/s; beside it overhead ms and sampled %.
**Tests:** overhead 0 + sample 100 → downstream throughput unchanged
(±2%); sample 50 → trace rate ≈ half offered.

### 16.15 Orchestrator + Tool Executor (Phase 4 aliases, no new kinds)

`orchestrator` → `service`, `tool-executor` → `worker`; registry +
learning text only. Workflows-before-autonomy is the learning spine
(chaining, routing, parallel, evaluator–optimizer, then ReAct-style loop
with a hard iteration cap - the engine's 32-hop `depth` ceiling silently
bounds loops; say so). The quantitative display is learning text, not a
fake stat: success ≈ `p^steps` **[derived]** - p=0.95, 10 steps ≈ 0.60,
20 steps ≈ 0.36. Tool-schema quality knob = learning text (better tool
definitions removed whole error classes in Anthropic's SWE-bench work).
Revisit a real `orchestrator` kind only when loop/step telemetry is
designed; do not ship display-only step knobs on the service alias.

### 16.16 Semantic Cache + deferred blocks (Phase 5, advanced)

`semantic-cache` → `cache` alias (existing keyed/probabilistic model is
the substrate; similarity threshold maps pedagogically to Keys held).
Learning must warn: near-duplicate ≠ identical; GPTCache "10×/100×" is
marketing, no production hit/false-hit rates sourced - ship qualitative
only. Fine-tuning Pipeline and Feature Store: **no registry entry** until
an advanced module exists (CS336 assignment-scale projects; classical-ML
comparison scenario). Model Registry: shrinks to config/version text in
Inference learning notes for API-consumption apps.

### 16.17 Build order and acceptance gate

Execution order, task granularity, per-task prompts, and acceptance
checks live in [`FINAL_AI_IMPLEMENTATION_PLAN.md`](./FINAL_AI_IMPLEMENTATION_PLAN.md)
(Tasks T0–T33, dependency-ordered; §16.18 wave-2 tasks are T17–T32).
Phase intent in one line: substrate → single-call app → retrieval ladder
(5.7% → 3.7% → 2.9% → 1.9% by flag toggles) → cache toggles → agency →
advanced. `pnpm lint`, typecheck, `pnpm test`, production build green at
each phase gate; desktop + narrow canvas inspected; keyboard/focus
untouched by this spec (no new chrome).

**Explicitly unmeasured - ship labelled, re-source before teaching:**
hosted-API $/1M ranges and provider TTFT/speed tables (Artificial
Analysis / LMSYS), MLPerf Inference numbers, chunked-prefill quantified
gains, embedding p95/tok/s, reranker ms/token-pair, ANN p95 at
10M–100M vectors, guardrail latency, semantic-cache production rates,
GPU-hour prices beyond the dated snapshots in §16.3.

### 16.18 Extended catalogue - second-wave components (researched Dec 2026)

Thirty-six further candidates were evaluated against the same discipline
as §16.2 (full notes: `research_notes/Applied AI components and learning/extended_serving.md`,
`extended_rag_agents.md`, `extended_platform.md`). The palette stays small
on purpose: **four** earn their own block (two now, one advanced, one
deferred until its prerequisite exists), the rest are knobs, toggles,
aliases, or composed presets of kinds already specified. §16.2 remains the
Phase 1–5 core; this section extends it. Stages: S1 first app · S2 RAG +
inference · S3 ops wrapper · S4 agents + human loops · S5 scale/governance
capstone (maps to Phases 1 / 2 / 1-knobs / 4 / 5 in §16.17).

| Candidate | Verdict | Stage | Lives as |
|---|---|---|---|
| Batch (offline) inference | Composition preset | S2 | Cron→Queue→Worker→Inference (batch pricing, §16.18.3) |
| Token streaming | Toggle | S1–S2 | Inference `streamOutput` (§16.18.2) |
| KV-cache-aware router | Alias now, scorer deferred (§16.18.4) | S5 | `kv-router` → `lb` alias |
| Disaggregated prefill/decode pools | Composition | S5 | Two Inference nodes + `phase` flag (§16.18.3) |
| Speculative draft model | Knob (already §16.4) | S2 | Inference `speculativeDraft` |
| GPU autoscaler | Alias | S3 | Existing `autoscaler` beside Inference |
| Tensor-parallel placement | Knob (new) | S5 | Inference `gpusPerReplica` + fit check (§16.18.2) |
| Replica fleet behind LB | Composition | S1 | LB → N×Inference (works with §16.4) |
| Query rewriting / HyDE | Preset | S2-late | Inference → fan-out → Retriever (§16.18.3) |
| Parent–child chunk retrieval | Preset/config | S2 | Ingestion config + db parent store (§16.18.3) |
| GraphRAG (global) | **Own kind, deferred** (§16.18.1) | S5 | New map-reduce kind; local KG = graphdb+vectordb preset |
| Corrective / Self-RAG loop | Preset + Inference mode | S4 | Orchestrator pattern + evaluator service (§16.18.3) |
| Citation grounding checker | Preset | S3 | Guardrails/Evals preset, per-claim fan-out (§16.18.3) |
| Session memory store | Preset | S2 | Thread-namespaced db/cache (§16.18.3) |
| Long-term user memory | Preset (advanced) | S4 | vectordb+db, worker write-back (§16.18.3) |
| Human-in-the-loop review queue | **Own kind** (§16.18.1) | S4 | New `reviewqueue` kind |
| Code-execution sandbox | Preset | S4 | Tool Executor on serverless/worker (§16.18.3) |
| Web search / fetch tool | Preset | S4 | Tool Executor presets (§16.18.3) |
| Structured-output validator | Toggle | S2 | Inference `enforceSchema` (§16.18.2) |
| Speech-to-text / Text-to-speech | Alias presets, deferred | S5 | Inference modes, duration/character scaled (§16.18.3) |
| Vision / multimodal | Toggle, deferred | S5 | Inference visual-token sizing (§16.18.2) |
| Prompt registry / version pin | Knob | S3 | Inference `promptVersion` + TTL (§16.18.2) |
| A/B + canary / shadow router | Knob + recipe; shadow deferred | S3–S4 | Gateway/LB weights; shadow needs the fan-out prerequisite (§16.18.4) |
| Feedback pipeline (thumbs→datasets) | Composition preset | S3 | pubsub→queue→worker→db (§16.18.3) |
| Dataset versioning / lineage | Knob (learning) | S3-late | On db/object-storage (§16.18.3) |
| Experiment tracking | Knob + composition | S3 / S5 | Evals knob (LLM exps); db+objectstore (training) |
| Drift / quality monitor | Knob + mode | S3–S4 | Evals `deferred` mode (§16.18.2) |
| PII redaction | **Own kind** (§16.18.1) | S3 | New `redactor` kind |
| Translation / localisation | Defer own block | S4 | Transcoder+Cache alias scenario (§16.18.3) |
| Abuse / anti-bot screen | Knob | S3 | AI Gateway score bands (§16.18.2) |
| Cost budget / spend cap | Knob | S3 | AI Gateway dollar bucket (§16.18.2) |
| Feature Store | Defer (S5 composition only) | S5 | Classical-ML comparison scenario; no entry |
| Fine-tuning Pipeline | **Own kind (advanced)** (§16.18.1) | S5 | New `finetune` kind |
| Model registry / catalog | Alias + pin knob | S3-lite / S5 | db+objectstore pattern; Inference `modelVersionPin` |
| Data labelling queue | Composition preset | S4 | Queue + Human Review Queue kind (§16.18.3) |

**Cross-cutting prerequisite - a true fan-out edge.** Edge `weight` today
*selects* a share of traffic for `route:'one'` kinds; it never multiplies a
request. Six candidates need one-to-many detached copies with independent
outcomes (HyDE multi-query, per-claim citation checks, shadow traffic,
STT chunking, GraphRAG map-reduce, translation 1→N). Precedent exists in
`transcoder.renditions` (detached emits per job). Implementable primitive,
Phase 4, no engine edit: a behaviour-level helper in `behaviour-ai.ts`
(working name `fanoutDetached`) that, on service completion, emits one
detached copy per configured output count/edge - pubsub/transcoder
pattern - while the parent resolves on its own result. Until it lands,
those candidates ship as presets whose fan-out count is a *cost/latency
model* on the parent kind, labelled as such, never as silent topology.

#### 16.18.1 Own-block components (deep specs)

**PII Redaction - `pii-redaction` → new kind `redactor` (S3, Phase 1-knobs wave).**
Registry: name "PII Redaction", category **AI Inference / RAG Pipeline / AI Training & RL / AI Safety & Evals**, icon
`Fingerprint` (add lucide import + `ICONS`), configSchema `generic`,
kind label `PII REDACTOR`. Unlike Guardrails (pass/block), this kind
*transforms*: the request always proceeds; what leaves differs.
Config: `entitiesPerRequest` (2, **assumption** - let the learner set
their corpus density); `detectionRecallPct` (90, **assumption** - no
published Presidio recall; docs give F2 guidance only);
`overRedactPct` (5, **assumption**); `msPerToken` (0.01 surcharge,
**unmeasured**, hint says so); `vaultEnabled` select on|off (pseudonymised
tokens instead of masking - side-edge to a Cache preset in topology text).
Behaviour: engine `serve` (capacity 64, queue 512, `serviceMs` 0);
`onAdmit` draws two unconditional rolls. Sim modelling choice (labelled
in the inspector): draw `entityRoll`, leak iff
`entityRoll < 1 − recall^entitiesPerRequest` (each entity detected
independently; a request leaks if any is missed - amended 2026-12-18) - the
honest output is the measured `leakRate` counter, not the formula; draw
`fpRoll`, over-redact iff `fpRoll < overRedactPct/100` (both counters
only; the request itself is never rejected by this kind). Surcharge
`tokensApprox × msPerToken` via `addServiceDelay` (tokensApprox =
`promptTokens`-style knob, default 500, reuse Inference naming).
`decorateStats`: `leakRate` (leaked ÷ passed), `redactedRate`,
`overRedactRate`. Placements taught identically: pre-ingestion,
pre-LLM egress, pre-logging - same kind, three wires.
Readout: primary leak % ("leak"), beside it redacted/s and over-redact %;
spark leak; meter = surcharge occupancy (held share via slots).
Learning seed: "Redaction trades leaks against over-redaction; the knob
pair (recall, over-redact) is the whole design." Tests: recall 0 →
every entity-bearing request leaks; recall 100 + overRedact 0 → leak 0;
measured leakRate tracks knob ±2pp at 10k requests.

**Human-in-the-Loop Review Queue - `human-review` → new kind `reviewqueue` (S4, Phase 4).**
Registry: name "Human Review Queue", category **Messaging**, icon
`UserCheck`, kind label `HUMAN REVIEW` (11 chars - fits). Why its own
kind and not a Worker preset: the resource is people with indefinite
waits (LangGraph interrupts checkpoint and wait indefinitely; resume
replays the node - idempotency is the lesson), so timeout/escalation
semantics differ from machine jobs.
Config: `reviewers` (slots/instance via existing capacity×instances;
preset capacity 5 - hint: Langfuse judge concurrency default 5 is
**vendor-stated** for machine judges, humans are yours to set);
`reviewSec` (120, **assumption/unmeasured** - no sourced human review
time exists); `escalateAfterSec` (0 = never - indefinite is the default
lesson); `accuracyPct` (98, **assumption**, display/stat only Phase 4).
Behaviour: worker discipline clone (`pullsFromQueues: true`,
`pump: 'sources'`, blocks on downstream) in `behaviour-ai.ts` - reuse
Worker pull mechanics exactly; difference is policy: queued items never
expire except via `escalateAfterSec` (rejection reusing
`'acquire-timeout'`; amended 2026-12-18: the deadline counts from when the item
was queued - a reviewer holds an item only until its deadline, and an item
already past it escalates the moment a reviewer pulls it), and `decorateStats` publishes queue wait from
source-queue `enterMs`. Staffing law in learning text (Little):
`reviewers ≥ λ_flag × E[review_time]`.
Readout: primary backlog waiting (source-queue depth, worker pattern) -
survives glance tier as the only honest headline; beside it reviewed/s
and busy %; spark backlog.
Tests: reviewers 1 × reviewSec 60 at 0.05/s flags → backlog grows
linearly; escalateAfterSec fires rejections at the deadline; crash
loses nothing queued (source queue survives, §9).

**Fine-tuning Pipeline - `fine-tuning` → new kind `finetune` (S5, Phase 5, palette-gated advanced).**
Registry: name "Fine-tuning", category **AI Inference / RAG Pipeline / AI Training & RL / AI Safety & Evals**, icon
`GraduationCap` (already imported for the learn UI - add to `ICONS`),
kind label `FINE-TUNE`, `stage: 'advanced'` (§16.19 gating).
Job-level, not request-level: behaves like Transcoder (pulls jobs,
detached outputs). Config: `gpuSlots` (capacity preset 2);
`trainingTokens` (10,000,000); `epochs` (3); `tokPerSecPerGpu` (20,000,
**assumption** - set from your trainer); `pricePer1MTokens` (0 = unpriced;
hint: OpenAI historical fine-tune $3–25/1M tokens **measured**, closed to
new users); `checkpointEveryFrac` (0.25 → detached checkpoint emits to
Object Storage via transcoder-style `emitDetached`).
Behaviour: `pullsFromQueues`, blocks; on start compute
`jobMs = trainingTokens × epochs / (tokPerSecPerGpu × gpuSlots) × 1000`
via `addServiceDelay` over `serviceMs` 0; drain books
`costUsd = tokens×epochs×price/1e6` counter and `jobsDone`.
`decorateStats`: `costPerRunUsd`, and learning-only stat
`inferencePremiumPct` = 50 (fine-tuned gpt-4.1 inference 1.5× base -
**measured** list ratio, display). Worked: 10M×3ep at $3–25/1M = $90–750/run (**derived** from measured band).
Readout: primary in-flight jobs ("training"); beside it $/run estimate
and jobs/hr; spark in-flight (transcoder pattern).
Learning seed: "A fine-tune is a billed training job plus an eval gate -
the gateway at inference time charges 1.5× for the result."
Tests: doubling epochs doubles jobMs; cost counter matches formula;
checkpoints emitted = 1/frac per job.

**GraphRAG (global) - own kind, DEFERRED until fan-out primitive (§16.18.1 prerequisite).**
Do not build in Phase 4. Sketch for Phase 5: indexing is a map-reduce
job (worker fan-out over chunks → community summarisation) modelled as
Transcoder-like detached fan-out; per-query the global mode reads
summaries for ~2.6% of corpus tokens vs 73.5% local (**measured**
arXiv:2404.16130 ratios on a ~1M-token podcast corpus; indexing
281 min there is config-bound - teach the *ratio*, never the minutes).
Local KG supervision ships now as a preset: `graphdb` (traversal
`serviceMs × 3^(depth−1)`, an ArchFlow modelling choice) + `vectordb`.

#### 16.18.2 Knobs, toggles, and flags (no new blocks)

Each states host kind, config field, default, and honest effect. All are
Phase 1–4 additions to already-specified kinds; topology mapping blocks
follow the §16.1 pattern (inspector unit → vendor unit).

- **Prompt version pin** (Inference, S3): `promptVersion` text/select
  (default `@latest`); `promptCacheTtlSec` (60 - Langfuse **vendor-stated**
  default; uncached fetch mean 39 ms / p99 69 ms **measured** on their
  cloud, 1,000 runs). Behaviour effect: on cache miss add
  `promptFetchMs` surcharge knob (default 39, hint = that measurement +
  "your SDK may differ"); rollback propagation ≤ TTL is learning text +
  a `staleServes` counter (requests served past a version flip within TTL).
- **Spend cap** (AI Gateway/`apigateway`, S3): `budgetUsdPerWindow` (0 =
  off), `budgetWindowSec` (3600), `flushIntervalSec` (60 - LiteLLM
  **vendor-stated**; exceed = HTTP 422 there). Behaviour: ext dollar
  bucket - pre-check estimated request cost (price knobs; inert when
  unpriced, say so), post-deduct actual **once per request** in
  `onDownstreamResult` (on success, or on the final attempt where
  attempt ≥ retries - never per attempt, or retries double-charge; the
  patch also sets `observesOutcome: true` on apigateway so the hook is
  guaranteed per attempt); strictest scope wins (global < key < user is
  learning text - one bucket in sim). Overshoot is the lesson:
  worst case ≈ `rps × flushInterval × $/request` (**derived**; $60 at
  100 rps × $0.01). Reject reason reuse `'rejected'`, counter
  `budgetRejectRate`. This is a patch to the apigateway behaviour -
  inventory it (§16.1 step 3).
- **Abuse bands** (AI Gateway, S3): `abuseBlockAbovePct` (90),
  `abuseChallengeAbovePct` (50) on a 0–1 score roll (reCAPTCHA v3 shape:
  score 0–1, token TTL 2 min - **vendor-stated**; default threshold 0.5
  there). Bands: allow / challenge (add `challengeMs` surcharge knob,
  **unmeasured**) / block (`'rejected'`). Roll unconditional; score
  distribution itself is **unmeasured** - uniform roll, labelled.
- **Drift monitor mode** (Evals, S3–S4): `mode` select inline|deferred.
  Deferred = sampling gate pass-through into Queue → judge Worker pool →
  Learning stat is `driftScore` display from Evidently **library
  defaults** (KS χ² p<0.05 ≤1k rows; Wasserstein/JS ≥0.1 >1k; drift when
  ≥50% columns drift - encode as labelled defaults, not measurements).
  Judge economics taught with numbers: $/day = traces × sample% × $/eval
  (100k × 1% × $0.05 = $50/day, **derived**); 5 concurrent × 3 s ≈
  6,000 evals/hr ceiling (**derived** from vendor-stated concurrency);
  margin of error ±9.8 pts @n=100 → ±3.1 @n=1,000 (**derived** stats).
- **Model version pin** (Inference, S3-lite): `modelVersionPin` text
  (`@champion` default); same pointer-flip pattern as prompt pin -
  teach once, apply twice. Full registry remains a db+objectstore
  composition (S5), no kind.
- **Streaming** (Inference, S1): `streamOutput` bool. Effect is
  presentational-honest: when on, readout primary becomes TTFT
  ("first token") instead of total; stats publish both `ttftMeanMs`
  (already §16.4) and `totalMeanMs`. Worked teaching pair (learning
  text): 300 ms vs 5,300 ms at 500 tok × 10 ms TPOT (**derived**).
  Overhead constant 0, labelled unmeasured. Wiring to the existing
  WebSocket Gateway for connection-holding is a preset, not new code.
- **Batch pricing** (Inference, S2): `pricingMode` interactive|batch;
  batch multiplies cost counters ×0.5 (**measured** OpenAI + Anthropic
  docs, both) and replaces TTFT display with completion-window stat
  (`deadlineHours` knob, default 24 - **measured** expiry; Anthropic
  "most <1h" is vendor-stated). Latency itself unchanged (queue owns it).
- **Tensor-parallel fit** (Inference, S5): `gpusPerReplica` select
  1|2|4|8. Substrate adds `gpuMemGiB` per tier (A100/H100 = 80).
  `decorateStats` publishes `fitsOnGpus` bool:
  `weightBytes ≤ gpuMem × gpus` and headroom after KV reserve; TP also
  divides per-GPU KV need in Phase B scheduler (per-rank KV independence).
  No latency fudge in Phase A. (Derived reference only: TP8 prefill
  all-reduce ≈3.76 GB/GPU/step - do not encode without a link model.)
- **Disaggregation flag** (Inference, S5): `phase` select
  colocated|prefill|decode on two wired nodes; prefill node's completion
  hands to decode node with a transfer surcharge at decode admission
  `kvBytes(promptTokens) / interconnectGBs` (`interconnectGBs` knob
  default 100, hint: **assumption** - 8B/4k ≈ 0.5 GiB ≈ 5.4 ms at that
  rate, **derived**). DistServe 7.4×/12.6×, Splitwise 1.4× @ −20% cost
  are **measured paper claims** - scenario/learning text only.
- **Structured output** (Inference, S2): `enforceSchema` bool.
  Constrained decoding guarantees schema adherence on supported schemas
  (**vendor claim**); first-request compile latency is **unmeasured** -
  encode zero delta, hint says so. Citations + structured outputs = hard
  400 at Anthropic (**measured** behaviour) - learning text. Optional
  validate-retry is a preset loop, not part of the toggle.
- **Vision sizing** (Inference, S5 deferred): `imageCount`,
  `imageWidthPx`, `imageHeightPx` default 0. Visual tokens billed into
  promptTokens via vendor formulas (**measured**): Anthropic
  `ceil(w/28)×ceil(h/28)`, caps 1,568 / 4,784 px-edge tiers; OpenAI
  `85 + 170×tiles`. Worked: 1000×1000 ≈ 1,296 tokens (**derived**,
  matches vendor example). Effect: promptTokens += visual tokens at
  admission; nothing else changes - that is the honest model.
- **STT/TTS sizing** (Inference presets, S5 deferred): service time
  scales with duration/chars instead of tokens. Prices (**measured**
  list): transcription $0.003–0.006/min batch, $0.017/min live; 25 MB
  file cap → chunk fan-out (needs §16.18 prerequisite); TTS $15/$30 per
  1M chars (tts-1/hd). Real-time factor / speaking rate **unmeasured** -
  `audioSecPerReq` / `charsPerReq` knobs with learner-set rates.

#### 16.18.3 Presets and compositions (scenario wiring, no new kinds)

Shipped as example architectures + learning text on host kinds. Numbers
are learning-text or stat-model inputs, never silent engine constants.

- **Query rewriting / HyDE** (S2-late): Inference (rewrite) → fan-out M →
  Retriever. HyDE **measured** (arXiv:2212.10496, DL19): nDCG@10
  44.5 → 61.3, recall@1k 74.6 → 88.0 (Contriever; generator-size effect
  Flan-T5-11B 48.9 vs GPT-175B 61.3 - model size is a knob with teeth).
  RAG-Fusion wall-time 1.77× is a single deployment (n=10) - label it
  single-case. Production p95 for rewriting **unmeasured**.
- **Parent–child retrieval** (S2): Ingestion config (parent 2048 /
  child 512 / grandchild 128 tokens - LlamaIndex **measured** example
  defaults) + parents in `database`; honest verdict in learning text:
  pairwise preference 0.525, correctness 4.267 vs 4.208 flat - roughly
  even, not a universal win.
- **Corrective/Self-RAG** (S4): Orchestrator pattern + evaluator
  `service`. CRAG **measured** (arXiv:2401.15884): evaluator accuracy
  84.3% vs ChatGPT 58.0% on PopQA; 52.8 → CRAG 59.8 → Self-CRAG 61.8;
  generation-only 0.363 s → 0.512 s (retrieval excluded - say so).
  Self-RAG as Inference mode knobs: retrieval threshold 0.2, beam 2,
  top-5 (its **measured config** values - cite as config, not results).
- **Citation checking** (S3): Guardrails/Evals preset; per-claim fan-out
  (needs prerequisite). Motivation **measured** (ALCE, arXiv:2305.14627):
  best models lack complete citation support ~50% of the time on ELI5.
- **Session memory** (S2): `database`/`cache` namespaced by request key
  (key inheritance already in engine). **Long-term memory** (S4):
  `vectordb`+`database` + background `worker` writes. Learning numbers:
  MemGPT DMR 32.1% → 92.5% with tiered memory (**measured**, paper);
  Mem0 +26% relative / p95 1.44 s vs ~17 s full-context is
  **vendor-authored** on a LOCOMO subset - label authorship.
- **Sandbox tool** (S4): Tool Executor preset on `serverless`/`worker`
  with hard caps. **Measured** vendor limits: Anthropic 5 GiB RAM /
  1 CPU / 90 s per cell / $0.05/container-hr after free allotment;
  OpenAI containers 1–64 GB, 20-min idle expiry, $0.03–1.92/20-min.
  Preset knobs = those caps; expiry modelled as keepWarmMs (lambda idiom).
- **Web search/fetch** (S4): Tool Executor presets. **Measured**
  (Dec 2026 snapshots, both vendors): search $10/1k calls + content
  tokens; fetch free beyond tokens (≈10 kB ≈ 2,500 tokens, **derived**).
- **Feedback pipeline** (S3): pubsub → message-queue → worker → database
  preset; idempotent writes keyed by trace id; curation worker adds
  expected outputs. Response rates **unmeasured** (scenario slider).
- **Labelling queue** (S4): message-queue → Human Review Queue kind
  (§16.18.1) with `redundancyK` annotators/item; agreement κ is a
  display stat only (no engine truth) - feeds datasets + judge calibration.
- **Dataset versioning** (S3-late): knob-level learning on db/object-
  storage; delta-vs-snapshot example **derived** (pure data, indexes
  excluded): 100k docs × 2 KB × 30 versions @1% churn ≈ 0.06 GB delta
  vs 6.1 GB full snapshots.
- **Translation scenario** (S4): Transcoder + Cache alias; Google
  Translate list **measured**: NMT $20/1M chars (first 500k/mo free),
  LLM $10+$10/1M, custom from $80/1M. 1→N languages multiplies cost by
  fan-out count (**derived**); latency/quality **unmeasured**. Revisit
  own block only with fan-out primitive + sourced latency.
- **Canary** (S3–S4, works today): weighted `route:'one'` split +
  Evals gate + Cron promote/abort recipe (Argo-style 10% → pause → 20%
  **vendor-stated** exemplar). Sample-size lesson (**derived**):
  Δ=1pt @ p=0.10 needs ≈14,700/arm (z=1.96/0.84) ⇒ the 1% canary arm at
  10 rps offered fills in ≈1.7 days (the bottleneck arm) -
  "why canaries feel inconclusive" is the teaching point. Shadow
  (discarded-response copy) is **deferred** (§16.18.4).
- **GPU autoscaler** (S3): existing `autoscaler` beside Inference;
  signal = KV-util/queue stats; warmup config in minutes with hint
  "GPU spin-up is minutes, not seconds" (**measured** doc behaviour,
  Dynamo Planner); repo preset signal timings stay labelled sim-scale.

#### 16.18.4 Deferred pending prerequisites (explicit, not silent)

- **Shadow traffic**: needs detached fan-out (one real call + one
  discarded copy) - inline fan-out joins would fail the real request
  when the shadow target fails. Unblocks with the §16.18 prerequisite.
- **KV-cache-aware router scorer**: Phase 4 ships registry alias
  `kv-router` → `lb` (least-loaded picker + learning text: a prefix hit
  is worth ≈166 ms TTFT at 8B/4k, ≈1,449 ms at 70B/4k, **derived** from
  §16.3 prefill math; SGLang RadixAttention "up to 6.4×" is **measured**
  but baseline-dependent). A true scorer needs an inventoried engine
  patch: extend `BehaviourCtx` with a scored-pick hook + prefix-residency
  map fed by the router's `onDownstreamResult`. Phase 5, with patch
  inventory entry - not before.
- **Feature Store**: S5 classical-ML-vs-LLM comparison scenario only.
  Feast's own guidance: pure-LLM apps without features need none;
  feature latency **unmeasured**. No palette entry.

### 16.19 How wave-2 components look in the current design system

No new visual language. Every component below renders through the
existing machine ([`DESIGN_SYSTEM.md`](./DESIGN_SYSTEM.md)): a neutral
216×104 card (HTML in `foreignObject`) + 120px drawer, header chip with
glyph, name, 11px uppercase kind label, instance badge and health mark;
a 16px mono primary readout (long values shrink, never truncate
mid-number); two secondary cells anchored to opposite edges; one
full-width load meter with warn tick; a per-kind stats footer in the
drawer (only utilisation / queue / p95 / throughput cells that apply to
that component - no structural zeros, no duplicates of the header);
area-filled
sparkline with endpoint dot. Below 70% zoom the same card degrades to
glance tiers (chip+name+primary+meter, then name+primary only) - so the
**primary readout is the component's identity at small zoom and must be
one short figure or word** (budget: about as long as "23ms" or "3/5").
Identity is glyph + kind label only: no per-kind color is added for any
wave-2 kind, color on canvas remains state (selection, health, faults,
traffic outcomes). Typography and tokens unchanged - Geist/UI scale,
tabular numbers, semantic tokens, both themes.

**Per-kind UI decisions** (library = palette entry; canvas = vendor
`readoutFor` case + `nodeVisuals.ts` glyph/label; inspector = existing
primitives only):

| Component | Palette | Category | Icon (lucide, add to `Workspace.tsx` `ICONS`) | Canvas kind label | Primary / a / b / spark | Meter driver |
|---|---|---|---|---|---|---|
| PII Redaction (`redactor`) | Own entry | AI Safety & Evals | `Fingerprint` | `PII REDACTOR` | leak % / redacted·s⁻¹ / over-redact % / spark leak | slot occupancy |
| Human Review Queue (`reviewqueue`) | Own entry | Messaging | `UserCheck` | `HUMAN REVIEW` | backlog waiting / reviewed·s⁻¹ / busy % / spark backlog | reviewer occupancy |
| Fine-tuning (`finetune`) | Own entry, advanced | AI Training & RL | `GraduationCap` (already imported; add to `ICONS`) | `FINE-TUNE` | jobs in flight / $·run⁻¹ est. / jobs·hr⁻¹ / spark in-flight | GPU-slot occupancy |
| AI Gateway (alias) | Own entry | AI Inference / RAG Pipeline / AI Training & RL / AI Safety & Evals | `Route` | shares `API GATEWAY` | = apigateway readout (admitted / refused / bad auth) | bucket drain (existing) |
| KV Router (alias) | Own entry, advanced | AI Inference / RAG Pipeline / AI Training & RL / AI Safety & Evals | `Waypoints` (reuse) | shares `LOAD BALANCER` | = lb readout (served / p99 / waiting) | util (existing) |
| Orchestrator (alias) | Own entry | AI Inference / RAG Pipeline / AI Training & RL / AI Safety & Evals | `Workflow` (reuse) | shares `SERVICE` | = service readout | held share (existing) |
| Tool Executor (alias) | Own entry | AI Inference / RAG Pipeline / AI Training & RL / AI Safety & Evals | `Cog` (reuse) | shares `WORKER` | = worker readout | held share (existing) |
| Semantic Cache (alias) | Own entry, advanced | Caching | `Gauge` (reuse) | shares `CACHE` | = cache readout (hit / p99 / served) | miss rate (existing) |

Alias honesty: on canvas an alias card is indistinguishable from its
host kind except the user-named label - differentiation lives in the
library, inspector learning text, and kind label of the *host*. Do not
fake distinct glyphs for aliases; the teaching point is "same machine,
different job".

**Knobs/toggles appear only in the inspector** (Configuration section,
existing `NumberField`/`SelectField` primitives with hint text carrying
source/date/unmeasured labels - the hint is where provenance lives, not
the canvas). Card-visible exceptions, each deliberate:
- Inference `streamOutput` on → primary readout swaps total→TTFT
  ("first token"); both figures remain in the drawer stats (§16.18.2).
- Inference tensor-parallel unfit (`fitsOnGpus = false`) → health
  `danger` + faulted square mark (existing health vocabulary), no new
  badge; the number to fix is in Configuration.
- AI Gateway spend-cap rejections fold into the existing "refused"
  a-cell (sum with throttled); the split shows in batch "Last
  simulation" via the tally plumbing (§16.1 step 8).
- Evals `deferred` mode: card unchanged; drift stat appears in batch
  results only (no live false precision).

**Strip kinds:** none of wave 2. The per-unit strip band stays reserved
for shard/replica/broker-style multi-unit kinds; review queue and
fine-tuning keep the secondary row (their a/b cells above) rather than
drawing per-reviewer/per-GPU strips - strips are for units you compare,
and these are pools you size.

**Advanced gating (new, minimal):** add optional
`stage?: "core" | "later" | "advanced"` to `ComponentDefinition`
(`src/lib/domain.ts`) + registry entries; library renders an 11px
uppercase `ADVANCED` `SurfaceLabel` beside the name for `advanced`
(text style only, no color, no lock - a learner may place it today and
read why they shouldn't yet). Marks: Fine-tuning, Semantic Cache,
KV Router. Everything else wave-2 defaults to core/later unmarked.
This is the only schema addition wave 2 needs; categories are **not**
extended - the nine existing `registryCategories` cover all placements
above (Human Review in Messaging beside Queue/Worker is intentional:
it is staffed infrastructure, not a model).

**Inspector anatomy per own-block kind** (existing accordions, learning
first): Learning (what/why/behaviour/use-cases/pros/cons/performance/
failure scenarios/real examples from registry `learning`) →
Configuration (fields in §16.18.1) → Resources only where meaningful
(redactor: latency/replicas ignored - say so in hint; reviewqueue:
replicas = reviewer instances, latency field ignored in favour of
`reviewSec`; finetune: replicas field ignored in favour of `gpuSlots`)
→ Last simulation (batch counters per §16.18.1 stats). Number stability
unchanged: fixed-size card, tabular mono, ellipsis in flexible cells;
long labels ("over-redact") go in captions, never values.

**Icon risk note:** lucide exports named above (`Fingerprint`,
`UserCheck`, `Route`) must exist in the installed `lucide-react`
version - a wrong name fails at compile via the `ICONS` import, which
is the safe failure mode; verify at implementation, fall back to `Box`
rather than guessing twice. Canvas glyphs for new vendor kinds come
from `nodeVisuals.ts` entries (§16.1 step 4) drawn in the same
stroke/currentColor style - no filled or colored glyphs.

### 16.20 Later-stage learning path (Steps 9–14)

Continues the prerequisites-first path in the research report (Steps
0–8). Ordering principle, unchanged: measurement before machinery,
evals before advanced retrieval, workflows before autonomy, and every
stage unlocks exactly the blocks it makes legible. Links use only
identifiers verified in the research notes.

| Step | Resource | Teaches | Unlocks |
|---|---|---|---|
| 9 | Ops wrapper, empirically: Langfuse pagination/judge docs (prompt fetch/TTL, judge concurrency - vendor-stated numbers in §16.18.2); LiteLLM benchmarks + budgets docs ([docs.litellm.ai](https://docs.litellm.ai/)); Evidently drift defaults (library defaults, §16.18.2) | Prompts as versioned config, dollars as a rate limit, drift as a monitored statistic, redaction vs blocking | Prompt pin, spend cap, abuse bands, Evals deferred/drift mode, **PII Redaction** |
| 10 | Advanced retrieval: HyDE ([arXiv:2212.10496](https://arxiv.org/abs/2212.10496)); RAG-Fusion ([arXiv:2402.03367](https://arxiv.org/abs/2402.03367)); CRAG ([arXiv:2401.15884](https://arxiv.org/abs/2401.15884)); ALCE citations ([arXiv:2305.14627](https://arxiv.org/abs/2305.14627)); LlamaIndex parent-child docs | Rewriting queries, correcting retrieval, verifying citations; every gain quoted with its baseline and n | Query-rewrite + corrective-RAG presets, citation checker preset, parent-child Ingestion config |
| 11 | Agents with tools, memory, humans: MemGPT (tiered memory; DMR measured), LangGraph interrupt/checkpoint docs, Anthropic/OpenAI sandbox + web-search docs (Dec 2026 snapshots) | Tools are budgeted external calls; memory is tiered storage, not prompt stuffing; humans are a staffed queue with indefinite waits | **Human Review Queue**, session/long-term memory presets, sandbox + web tool presets |
| 12 | Multimodality economics: vendor STT/TTS/vision pricing + token formulas (measured list, §16.18.2) | Non-text inputs are still tokens with a sizing formula | Inference vision toggle, STT/TTS presets (all deferred-module behaviour) |
| 13 | Serving at scale: DistServe ([arXiv:2401.09670](https://arxiv.org/abs/2401.09670)); Splitwise ([arXiv:2311.18677](https://arxiv.org/abs/2311.18677)); NVIDIA Dynamo routing/planner docs (KV-aware cost model, GPU spin-up); vLLM parallelism docs | Phase separation, placement as capacity math, routers that price cache locality | `phase` flag (disaggregation), tensor-parallel knob + fit check, KV Router alias, GPU-autoscaler recipe, batch composition |
| 14 | Governance capstone: GraphRAG ([arXiv:2404.16130](https://arxiv.org/abs/2404.16130)); CS336 training systems (Step 8 revisited); Feast docs (feature-store × LLM comparison) | Global retrieval is a summarisation pipeline; training is a job with a gate; not every ML system needs every store | **Fine-tuning** (advanced), GraphRAG-global kind (deferred until fan-out), model-registry full pattern, feature-store scenario |

Gate between stages is the same as before: a stage's blocks appear in
the palette (or as presets) only when the previous stage's misconception
is breakable on canvas - e.g. Step 10 presets are pointless until the
5.7% → 1.9% ladder (Phase 2) can be reproduced, and Step 13's phase
flag until TTFT/TPOT separation (Phase 0/1) is trusted.

## Composition patterns (what emerges between components)

These fall out of the shared mechanics; each is pinned by a scenario in
`src/lib/sim/behaviour.test.ts`.

- **Slot-holding cascade.** Blocking kinds (service/worker/lambda) hold slots
  through downstream waits. One slow leaf (db) therefore fills every upstream
  slot pool in turn: db queue → server parked slots → server queue sheds →
  client timeouts. The bottleneck readout names the leaf (highest own-work
  utilisation), not the loudest victim.
- **Fan-out join.** Default routing calls *every* downstream in parallel and
  fails if any fails; latency is own-time + slowest child. Fan-out is for
  replication-style feeds downstream of stores, and for deliberately parallel
  calls - it is not load balancing. Load balancing is the LB/gateway
  single-pick kinds.
- **Cache-aside multiplication.** Hit rates multiply across layers
  (CDN 0.92 × cache 0.8 ⇒ origin sees ~1.6%). Misses pay the full downstream
  path; hits cost only the cache’s own ~2–3ms lookup.
- **Queue decoupling.** A queue breaks the slot-holding chain: producers see
  a ~1ms ack, consumers pull at their own pace, and overload becomes queue
  depth (visible) instead of caller failures - until the buffer fills, when
  producers shed. Worker failures after ack are invisible to producers.
- **Pull vs push.** Workers pull from wired queues by structure,
  oldest-first across queues; queue→worker edges are not request paths, so
  partitions and pauses on the queue don’t stop draining of buffered work.
  Stream-broker delivery is the opposite: push, cursor-advances-first,
  at-most-once per attempt at preset retries.
- **Admission order is the lesson.** Gateway: bucket → auth → slots.
  Limiter/breaker: decide at the door, spend nothing downstream when refusing.
  Object store: bucket *before* slots (a shed request still burned its token).
  Cache: error rolls before the hit decision.
- **Timeouts don’t cancel work.** A timed-out call keeps running abandoned,
  holding its downstream slot - with retries this is retry amplification,
  measurable as downstream attempts ≈ (1 + retries) × offered against a dead
  dependency, and bounded only by a breaker in front.
- **Crash asymmetry.** Engine queues die instantly on crash; self-managed
  pools (db, replica) survive and drip through full service times,
  succeeding if healed in time. Planning for “crash = instant fail” is wrong
  for half the catalog - the card’s queue depth after a crash tells you which
  kind you’re looking at.
- **Proportions at the tiers.** Throughput ceilings compose as
  `instances × capacity / serviceMs` per tier, minus lock/queue terms:
  a chain is as fast as its slowest tier’s *effective* ceiling, where a
  blocking tier’s effective service time includes its downstream waits.
  Sizing one tier in isolation (more db instances against a lock-bound write
  share, more server replicas against a saturated db) moves nothing - the
  bottleneck readout names the binding tier.

## Designing applied-AI components on this foundation

The full build-ready specification - per-component config fields, vendor
behaviour mechanics, formulas with measured/derived/unmeasured labels,
readouts, touchpoint checklist, and acceptance tests - is §16 above.
The one-line summary of that audit: the vendor already ships the
`vectordb` mechanic, so Vector DB is knobs + learning; Inference needs
genuinely new behaviour (prefill/decode under a KV-memory pool - the gamma
service-time model cannot express the batching knee or the KV cliff);
everything else is either a small new passthru/serve behaviour or an
alias/composed pattern. Encode the sourced numbers, label the rest
unmeasured in the inspector rather than inventing constants.

**Design rule that fell out of this audit:** new behavior belongs in the
vendor behavior modules (upstream-style, deterministic, config-driven) behind
the same `buildTopology` mapping - never in Buildsys-side adjustments to
numbers after the fact. Every number on a card should trace to a snapshot or
tally field (see `docs/SIMULATION.md`).

---

## 16.21 More inference-serving components (wave 3)

The inference-service kind (§16.4) is one block per model deployment. These
components sit around it inside an inference environment: the batcher that
forms groups before they reach the GPU, and the canvas-level primitives that
make an inference system trainable and observable end-to-end.

### Continuous Batcher (`continuous-batcher` → new kind `batch`, wave 3)

Sits between clients and the Inference Service. It accepts requests into a
batch buffer and releases them as a group: either when the buffer reaches
`maxBatchSize` or when `maxWaitMs` has elapsed since the first waiting
request. Released requests are dispatched to downstream inference in the same
admission tick so the serving scheduler can group them into one step - the
canvas-level model of continuous batching (vLLM-style). Bigger batches
amortize prefill across more tokens; head-of-line wait grows with
`maxWaitMs`. A batcher that never fills is just a queue with extra latency,
so batch size - not raw speed - is the knob.

**Config:** `maxBatchSize` (16), `maxWaitMs` (50 - **assumption**, no
sourced batcher latency; set from your scheduler), `minBatchSize` (1 - don't
release below this unless the timeout fires), `formMs` (1 - **assumption**,
cost to form and dispatch a batch), `queueLimit` (256).

**Behaviour:** self-managed ext buffer exactly like `db` (§6) - arrivals park
in the buffer, the queue is killed on crash, in-flight batches drain and
complete or fail at completion. `blocksOnDownstream: false` - the batcher
releases and does not pin slots while inference works. `pump: 'none'`. On
admit: enqueue with an arrival timestamp; if the buffer count reaches
`maxBatchSize`, release a full batch now; otherwise, if this is the first
waiting request, arm `wakeAfter(maxWaitMs)` to release a partial batch. On
release: book `formMs` service, then each released request proceeds
downstream as an ordinary call stamped with the same batch id. Shed at
`queueLimit` when the buffer fills.

**Readout.** Primary: mean batch size. Beside it: wait-before-release ms and
released/s. Spark: mean batch size. Meter: buffer occupancy
(`load() = buffered / queueLimit`).

**Learning seed.** "Batch size, not speed, is the knob - a half-empty batch
pays full prefill per token."

**Acceptance tests.** maxBatchSize 4 at a steady 100 rps → mean batch ≈ 4
(±1); maxWaitMs 0 → wait ≈ 0 ms and batch ≈ 1; maxBatchSize 16 at low rps →
wait climbs toward maxWaitMs; buffer full at queueLimit → shed.

---

## 16.22 RL environments (wave 3)

A new component family: the reinforcement-learning half of an applied-AI
canvas. Where §16 models serving (one request → one answer), RL models a
loop: an **agent** acts on an **environment**, the environment returns
reward, a **reward model** scores outcomes, transitions are stored in a
**replay buffer**, and a **trainer** (PPO-style) consumes minibatches to
update the policy. None of these kinds exist in `behaviour-ai.ts` yet - this
section is the build-ready spec; each needs a new vendor kind registered via
the §16.1 touchpoint checklist, with behaviour added to `behaviour-ai.ts`
and an engine mapping block in `topology.ts`. No engine edit is required
beyond the kind registration (the `onWake`/`wakeAfter` and `emitDetached`
primitives the RL trainer reuses already exist).

| Canvas block | Registry type | Vendor kind | New behaviour? | Wave |
|---|---|---|---|---|
| Continuous Batcher | `continuous-batcher` | `batch` | **New** (self-managed batch buffer) | 3 |
| RL Environment | `rl-environment` | `env` | **New** (per-key episode state) | 3 |
| Agent / Policy | `agent` | `agent` | **New** (blocks on env) | 3 |
| Reward Model | `reward-model` | `rewardmodel` | **New** (passthru scorer) | 3 |
| Experience Replay Buffer | `replay-buffer` | `replay` | **New** (sampled, not FIFO) | 3 |
| RL Trainer (PPO-style) | `rl-trainer` | `rltrainer` | **New** (pulls, GPU job) | 3 |

Category: all six sit in **AI Inference / RAG Pipeline / AI Training & RL / AI Safety & Evals** except Replay Buffer, which
sits in **Messaging** (it is staffed/sized buffer infrastructure beside the
queue, intentional - see §16.19).

### 16.22.1 RL Environment (`rl-environment` → new kind `env`, wave 3)

The environment half of the loop. It receives an action, advances one
simulated step, and returns (next observation, reward, done). One client key
= one episode; when `done` the episode auto-resets (or is rejected if
auto-reset is off). The step itself is fast - the environment is the model,
not the learner, so there is no training inside this block.

**Config:** `stepMs` (5 - **assumption/unmeasured**, no sourced env step
time; set from your simulator), `maxEpisodeSteps` (500), `resetPolicy`
select `auto|reject` (auto - auto-reset the key after `done`), `rewardSparse`
select `off|on` (off), `rewardMean` (1.0 - **assumption**), `rewardStd`
(0.5 - **assumption**).

**Behaviour:** engine `serve` (capacity 64, queue 512, `serviceMs` 0),
non-blocking, `blocksOnDownstream: false`, `pump: 'own'`. Maintains per-key
episode state (step count, running return, `done` flag) in ext. On admit:
if `done` for that key and `resetPolicy === reject` → reject `'rejected'`;
otherwise advance one step: add `stepMs` service delay, sample a reward
(sparse: 0 until terminal then ±1; dense: normal(`rewardMean`,
`rewardStd`)), increment the step, mark `done` at `maxEpisodeSteps` or a
terminal roll, book the reward into the key's running return, return
`'downstream'` so the reward continues to a reward model or logger.
`decorateStats`: `episodesPerKey` (resets per key), `meanReturn`,
`meanSteps`, `activeEpisodes` (keys with an open episode).

**Readout.** Primary: mean return/episode. Beside it: episodes/s and mean
steps/episode. Spark: return.

**Learning seed.** "The environment is deterministic given a seed; the
policy is what varies - put the knob on the agent, not the env."

**Acceptance tests.** maxEpisodeSteps 10 at a steady 10 rps on one key →
episodes/s ≈ 1 and mean steps ≈ 10; `resetPolicy: reject` after done → new
requests on that key rejected as `rejected` until a fresh key; rewardMean 1
× meanSteps 10 → mean return ≈ 10.

### 16.22.2 Agent / Policy (`agent` → new kind `agent`, wave 3)

The learner half: chooses an action, calls the environment (downstream), and
accumulates the episode return. It **blocks on downstream** while the env
step resolves, so a slow environment pins agent slots exactly like a slow db
pins a server (§3). Action choice is an epsilon-greedy roll so the
exploration knob is visible on canvas.

**Config:** `policyMs` (5 - **assumption**), `explorationPct` (10),
`actionSpace` select `discrete|continuous` (discrete), `actionsN` (6).

**Behaviour:** engine `serve` (capacity 16, queue 128),
`blocksOnDownstream: true`. On admit: roll exploration (adds `policyMs`
delay either way), dispatch downstream to the env; on env completion book the
received reward into the key's running return, increment step, count the
action, return `'downstream'` so the result continues. `decorateStats`:
`meanReturn`, `episodesPerKey`, `explorationRate` (share of exploratory
actions).

**Readout.** Primary: mean return. Beside it: episodes/s and exploration %.
Spark: return.

**Learning seed.** "Success compounds per step (p^steps) - the orchestrator
lesson (§16.15) applies to agents too: long loops collapse end-to-end
success."

**Acceptance tests.** explorationPct 100 → every action exploratory;
policyMs 5 at 20 rps → service time ≈ 5 ms; mean return ≈ rewardMean ×
meanSteps of the wired env.

### 16.22.3 Reward Model (`reward-model` → new kind `rewardmodel`, wave 3)

Scores a (state, action) or preference pair and turns model output into a
scalar reward - the RLHF scoring piece. Like Guardrails it is a gate, but
instead of block/pass it emits a score side-metric and **always forwards**
the request. Place it after the environment (or after inference in an RLHF
loop).

**Config:** `scoreMs` (2 - **assumption**), `pairMode` select `off|on` (off -
score two candidates and keep the higher), `rewardBias` (0).

**Behaviour:** engine `serve` (capacity 64, queue 512), non-blocking,
passthru. On admit: add `scoreMs` delay; sample a score =
`rewardBias` + noise (normal 0, 1 - **assumption**, label it); book the
score into counters; return `'passthru'` so downstream still receives the
original request. `decorateStats`: `scoredPerS`, `meanScore`.

**Readout.** Primary: mean score. Beside it: scored/s and rewardBias. Spark:
score.

**Acceptance tests.** pairMode off → scored == offered; scoreMs 0 →
downstream throughput unchanged (±2%); meanScore tracks rewardBias ±0.1 at
10k requests.

### 16.22.4 Experience Replay Buffer (`replay-buffer` → new kind `replay`, wave 3)

Stores transitions `(s, a, r, s', done)` and serves them to a trainer as
random minibatches - unlike the message queue, which delivers
oldest-first. A producer enqueues transitions with an instant ~1ms ack and
sheds when the buffer fills; the buffer is lost on crash (engine queue
semantics, like message-queue). A trainer wired from it pulls random
minibatches (structural pull: queue→trainer wiring), paced by the trainer's
slots, booking `sampleMs` per batch.

**Config:** `capacity` (100000 transitions), `batchSize` (32),
`sampleMs` (1 - **assumption**, cost to sample/draw a minibatch).

**Behaviour:** message-queue substrate (`ackAndBuffer`, shed at `capacity`,
buffer lost on crash) with sampling instead of FIFO delivery: enqueue acks
in ~1ms and detaches the transition onto a self-managed buffer; a downstream
trainer pulls `batchSize` random transitions per wake. Non-blocking enqueue;
the pull holds trainer slots. `decorateStats`: `bufferedDepth`, `inRate`,
`outRate`, `sampledPerS`.

**Readout.** Primary: buffered depth. Beside it: in/out rates and sampled/s.
Spark: depth.

**Learning seed.** "Random sampling breaks correlation between consecutive
transitions - that is the whole point of replay."

**Acceptance tests (amended 2026-12-18).** Sampling draws with replacement
and never removes transitions; at capacity the oldest transition is
overwritten (standard experience replay, e.g. DQN) rather than new ones
shed. Capacity 100 at a sustained 1000 rps → depth caps at 100 and stays
there; batchSize 32 → one minibatch per 32 new transitions, sampled/s ≈
offered.

### 16.22.5 RL Trainer / PPO (`rl-trainer` → new kind `rltrainer`, wave 3)

Pulls minibatches from the replay buffer and runs one training step (policy
/ value update). Modelled like Fine-tuning (§16.18.1): a GPU job whose
duration is tokens ÷ throughput, emitting a detached checkpoint on
completion. One pull = one training job from the buffer.

**Config:** `gpuSlots` (capacity preset 2), `batchSize` (32),
`tokensPerSample` (512), `epochsPerBatch` (4), `tokPerSecPerGpu` (20000 -
**assumption**, set from your trainer), `pricePer1M` (0 - unpriced),
`checkpointEveryFrac` (0.25 → detached checkpoint emits to Object Storage
via `emitDetached`).

**Behaviour:** `pullsFromQueues`, `blocksOnDownstream: true`. Job ms =
`batchSize × tokensPerSample × epochsPerBatch / (tokPerSecPerGpu ×
gpuSlots) × 1000` via `addServiceDelay` over `serviceMs: 0`. On completion:
`jobsDone`, `costUsd = tokens × epochs × price / 1e6`, `fanoutDetached`
checkpoints (`1/frac` per job). `decorateStats`: `costPerBatchUsd`,
`jobsDonePerS`, `inferencePremiumPct` (50, display-only analogue of
fine-tuning's inference premium).

**Readout.** Primary: jobs in flight. Beside it: $/batch est. and batches/hr.
Spark: in flight (transcoder/fine-tune pattern).

**Learning seed.** "A training step is a billed GPU job - duration is the
formula, not a slider you tune by feel."

**Acceptance tests.** doubling `epochsPerBatch` doubles jobMs; cost counter
matches the formula; checkpoints emitted = 1/frac per job.

---

## 16.23 Registry and behaviour status (wave 3)

None of the six RL wave-3 kinds, nor the continuous batcher, have vendor
behaviour in `src/vendor/sim/sim/behaviour-ai.ts` yet, and none are in
`src/lib/registry.ts`. To land them, follow §16.1 steps 1–9 per kind:
`NodeKind` + `NodeConfig` fields → presets + `DEFAULT_LABEL` → behaviour
module registered via `ALL.push(...)` → `Canvas.tsx` `readoutFor` case +
`nodeVisuals.ts` glyph/label → `registry.ts` entry → `topology.ts`
`OUR_TO_THEIRS` mapping block → `Workspace.tsx` `ConfigFields` branch +
lucide import + `ICONS` entry → tally plumbing if a new stat appears in the
"Last simulation" line → tests in `behaviour.test.ts`. The RL trainer and
continuous batcher reuse existing primitives (`emitDetached`, `wakeAfter`,
self-managed pools) so they need no engine-core change.

**Icon risk note:** candidate lucide names (`Layers` for batcher, `Bot` /
`Play` for agent, `Target` for env, `Shuffle` for replay, `Gauge` / `Save`
for reward model and trainer) must exist in the installed `lucide-react`
version - a wrong name fails at compile via the `ICONS` import, which is the
safe failure mode; verify at implementation and fall back to `Box` rather
than guessing twice (same rule as §16.19).

**Typography/tokens unchanged:** Geist/UI scale, tabular numbers, semantic
tokens, no per-kind color - color on canvas remains state (selection,
health, faults, traffic outcomes), and identity stays glyph + kind label.

---

## 16.24 More inference-serving components (wave 3)

These sit alongside the Inference Service (§16.4) and the Continuous
Batcher (§16.21) inside an inference environment. None of them have vendor
behaviour yet; each needs the §16.1 touchpoint checklist.

### KV Cache Manager (`kv-cache-manager` → new kind `kvcache`, wave 3)

Manages paged KV-cache blocks for one or more Inference Services upstream.
It owns the memory budget (GiB), tracks which blocks are hot/cold, evicts on
pressure (LRU), and reports prefix-cache residency so a router can steer
requests to a replica that already holds the prefix. It does **not** run
model forward passes - it is the memory bookkeeping layer that PagedAttention
and prefix caching sit on top of.

**Config:** `poolGiB` (60), `blockTokens` (16 - tokens per KV block),
`evictionPolicy` select `lru|lfu|fifo` (lru), `prefixResidencyTtlSec` (300),
`maxBlocks` (0 = derive from poolGiB and blockTokens).

**Behaviour:** self-managed ext pool like `db` (§6), non-blocking,
`blocksOnDownstream: false`. On admit (a request arrives holding a KV
reservation): compute `blocksNeed = ceil((promptTokens + outputTokens) /
blockTokens)`, check `freeBlocks >= blocksNeed`, else evict coldest blocks
until fit or shed at queue limit. On drain/completion: free blocks back to
the pool. `decorateStats`: `freeBlocks`, `usedBlocks`, `evictionsPerS`,
`prefixHitRate` (share of requests whose blocks were already resident).

**Readout:** Primary: free blocks / total blocks. Beside it: evictions/s and
prefix-hit %. Spark: used-block fraction.

**Calculation:** `maxBlocks = floor(poolGiB × 2^30 / (blockTokens × kvBytesPerToken(card)))`, with `card` from the node's `modelCard` (default llama31-8b). The pool is re-read on every admit, so live edits resize it. A request's blocks are held until it resolves, then stay resident as prefix cache; eviction reclaims only those cached blocks, and a request is shed only when in-flight blocks alone leave no room. `evictionPolicy` is display-only (the eviction count is the same under LRU and FIFO). A prompt compressor upstream overrides `promptTokens` per request. (Amended 2026-12-18.)

**Learning seed.** "The KV pool is a fixed memory budget; context length
divides concurrency because each sequence reserves blocks for its full
length."

**Acceptance tests.** poolGiB 60, 8B GQA (0.125 MiB/token), blockTokens 16
→ maxBlocks = 60 × 2^30 / (16 × 131,072) = 30,720; a 4k-context request needs 256 blocks; admitting
120 such requests exhausts the pool (the KV cliff); eviction runs only when
a new request can't fit.

---

### Speculative Decoder (`speculative-decoder` → new kind `specdecode`, wave 3)

Wraps a small draft model and a large target model. The draft proposes `k`
tokens per step; the target verifies them in one forward pass and accepts
the prefix that matches. Accepted tokens skip a full target forward pass;
rejected tokens cause a rollback and re-sample. Implemented as a kind that
sits between a client and two Inference Services (draft + target) or as a
single logical block with an internal `acceptanceRate` knob.

**Config:** `draftTokensPerStep` (4), `acceptanceRatePct` (75 - **assumption**,
measured anchors: 3.55× gain at batch 1 on 70B fp8/H200 with a 1B draft),
`draftLatencyMs` (5 - **assumption**), `targetLatencyMs` (20 - **assumption**),
`rollbackCostMs` (2 - **assumption**, cost to discard and re-sample).

**Behaviour:** engine `serve`, capacity 16, queue 128, `blocksOnDownstream:
false`. On admit: the draft runs `k` sequential passes, then the target
verifies them in one pass. Drafts are accepted in order until the first
rejection, so expected accepted = `α(1 − α^k)/(1 − α)` (`k` when α = 1) and
tokens per step = accepted + 1 (the target's own token) = `(1 − α^(k+1))/(1 − α)`
(Leviathan et al. 2023). Duration per step = `k × draft + target` + rollback
cost for rejected drafts. Returns `'downstream'` so the
accepted tokens continue to the next step or to output. `decorateStats`:
`acceptedPerS`, `rejectedPerS`, `effectiveTokPerS`, `speedupVsNoDraft`.

**Readout:** Primary: effective tok/s. Beside it: acceptance % and draft/target
latency. Spark: effective tok/s.

**Calculation (amended 2026-12-18):** with `k = draftTokensPerStep`, `α = acceptanceRate/100`: `accepted = α(1 − α^k)/(1 − α)`, `tokensPerStep = accepted + 1`. `stepMs = k × draftLatencyMs + targetLatencyMs + (k − accepted) × rollbackCostMs`. `effectiveTokPerS = tokensPerStep / stepMs × 1000`. `speedupVsNoDraft = effectiveTokPerS / (targetLatencyMs-based baseline tok/s)`.

**Learning seed.** "Speculative decoding gains shrink at high batch when the
system is already compute-saturated (§16.3); the 3.55× anchor is batch 1 on
70B fp8/H200 with a 1B draft."

**Acceptance tests.** acceptanceRate 100 → every draft token accepted, no
rollback, k + 1 tokens per step; acceptanceRate 0 → all rejected, one token
per step at `k × draft + target`, so speedup < 1 (drafting is pure
overhead); k 4 at 75% → (1 − 0.75⁵)/0.25 ≈ 3.05 tokens/step.

---

### Prompt Compressor (`prompt-compressor` → new kind `compress`, wave 3)

Compresses a long prompt into fewer tokens before it reaches the Inference
Service, trading a small compression cost for reduced prefill and KV
pressure. Modelled as a passthru that rewrites `promptTokens` downstream.

**Config:** `compressionRatio` (0.5 - 50% token reduction, **assumption**),
`compressMsPerTok` (0.005 - **assumption**), `minPromptTokens` (64 - never
compress below this), `qualityLossPct` (2 - **assumption**, display-only
hint that compressed prompts may lose recall).

**Behaviour:** engine `serve`, capacity 64, queue 512, non-blocking passthru.
On admit: `compressedTokens = min(promptTokens, max(minPromptTokens, floor(promptTokens ×
compressionRatio)))`, where `promptTokens` is an upstream compressor's value
if any, else the node's own; add `compressMsPerTok × promptTokens` delay; rewrite the
request's effective prompt length to `compressedTokens` so downstream
Inference computes prefill/KV on the smaller number; return `'passthru'`.
`decorateStats`: `tokensSavedPerS`, `compressedRate`, `meanCompressionRatio`.

**Readout:** Primary: tokens saved/s. Beside it: compression ratio and
compress ms. Spark: tokens saved.

**Calculation:** `tokensSaved = promptTokens - compressedTokens`. `costMs = promptTokens × compressMsPerTok`. Downstream prefill ≈ `2 × params × compressedTokens / (mfu × peakFlops)` (§16.3 formula) instead of on the raw prompt.

**Learning seed.** "Compression pays when prefill/KV cost exceeds the
compression cost; quality loss is real but unmeasured here."

**Acceptance tests.** compressionRatio 0.5 on 1000-token prompt → 500 tokens
downstream, 500 saved; minPromptTokens 64 on a 100-token prompt → 64
(the floor); on a 30-token prompt → no compression (stays 30); compressMsPerTok 0.005 on 1000 tokens → 5 ms.

---

### Model Router (`model-router` → new kind `modelrouter`, wave 3)

Routes each request to one of several downstream Inference Services based on
difficulty (easy → small/cheap model, hard → large/expensive model). The
classification is represented by edge weights or a per-request roll, not a
separate model. Same machine family as Load Balancer but with a
difficulty-aware split.

**Config:** `easyThresholdPct` (60 - share of traffic classed easy,
**assumption**), `routeBy` select `weight|difficultyRoll` (weight - uses
edge weights on the two downstream wires). `easyModelLatencyMs` /
`hardModelLatencyMs` were removed 2026-12-18: each downstream model owns its
latency.

**Behaviour:** engine `serve`, capacity 64, queue 256, `route: 'one'` (picks
exactly one downstream edge). On admit: if `routeBy === difficultyRoll`,
roll once; easy → the first wired edge, hard → the last wired edge. Latency is
the chosen downstream model's service time; the router itself adds ~0ms
(passthru decision). `decorateStats`: `easyRate`, `hardRate`, `meanRouteMs`.

**Readout:** Primary: routed/s. Beside it: easy % and hard %. Spark: routed
rate.

**Calculation:** If edge weights differ, `pickWeightedOrLeastLoaded` (§0)
does weighted-random pick; the easy/hard split is the weight ratio, not a
per-request model. `meanRouteMs` is measured: admit to resolve through the
chosen model (≈ `easyShare × easyModel + hardShare × hardModel`).

**Learning seed.** "The biggest model for every query is a billing decision,
not a quality decision (§16); the router makes the split visible on canvas."

**Acceptance tests.** easyThreshold 60 at 100 rps → ≈60 easy / 40 hard;
routeBy weight with 3:1 edge weights → ≈75% to the heavier edge; routeBy
difficultyRoll → split matches the knob.

---

## 16.25 More RL environment components (wave 3)

These extend the RL family from §16.22 (Environment, Agent, Reward Model,
Replay Buffer, Trainer) into multi-agent and curriculum scenarios.

### Multi-agent Environment (`multi-agent-env` → new kind `menv`, wave 3)

Extends the single-agent RL Environment (§16.22.1) to `nAgents` agents
acting in the same shared environment. Each agent has its own key/episode;
the environment steps all agents together or round-robin, and returns a
joint observation plus per-agent rewards. Agents can cooperate (shared
reward) or compete (zero-sum).

**Config:** `nAgents` (2), `stepMs` (5 - **assumption**), `maxEpisodeSteps`
(500), `rewardMode` select `shared|competitive|independent` (shared),
`stepOrder` select `simultaneous|roundRobin` (simultaneous).

**Behaviour:** engine `serve`, capacity 64, queue 512, `blocksOnDownstream:
false`. Maintains per-agent episode state in ext (step count, return, done).
On admit: advance one environment step for all active agents: add `stepMs`,
sample per-agent reward (shared: same reward to all; competitive: sum zero;
independent: separate rolls), increment steps, mark done per agent at
`maxEpisodeSteps` or terminal roll, return `'downstream'` so each reward
continues to that agent's Reward Model. `decorateStats`: `agentsActive`,
`meanReturnPerAgent`, `jointEpisodesPerS`.

**Readout:** Primary: mean return per agent. Beside it: joint episodes/s and
active agents. Spark: return.

**Calculation:** `stepCost = stepMs` regardless of agent count (simultaneous)
or `stepMs × nAgents` (round-robin, labelled). Competitive rewards sum to 0
per step. Shared reward = one roll broadcast to all agents.

**Learning seed.** "Multi-agent adds non-stationarity: each agent's policy
changes the environment the others see (§16.12-16.13 patterns apply per
agent)."

**Acceptance tests.** nAgents 2, shared reward → both agents get identical
return; competitive → per-step rewards sum to 0; maxEpisodeSteps 10 → joint
episodes/s ≈ offered / 10.

---

### Vectorized Environment (`vectorized-env` → new kind `venv`, wave 3)

Runs `nEnvs` independent environment copies in parallel, vectorizing the
step so one admission tick advances all of them. Used by the RL Trainer to
collect experience faster than a single env. Each sub-env has its own key.

**Config:** `nEnvs` (8), `stepMs` (5 - **assumption**), `maxEpisodeSteps`
(500), `batchStep` select `on|off` (on - step all envs in one tick).

**Behaviour:** engine `serve`, capacity 64, queue 512, non-blocking. On
admit: if `batchStep on`, advance all `nEnvs` sub-envs in one tick: add
`stepMs` once (vectorized), sample `nEnvs` rewards, reset any that hit
`done`, return `'downstream'` for each. If off, behaves like a single env.
`decorateStats`: `envsActive`, `stepsPerS` (counts sub-env steps), `throughputVsSingle`.

**Readout:** Primary: sub-env steps/s. Beside it: active envs and batch
step ms. Spark: steps/s.

**Calculation:** `stepsPerS = nEnvs × 1000 / stepMs` when batched. `throughputVsSingle = stepsPerS / (1000 / stepMs)` = `nEnvs` (ideal linear speedup).

**Learning seed.** "Vectorization multiplies experience collection linearly
until the trainer or replay buffer becomes the bottleneck."

**Acceptance tests.** nEnvs 8, stepMs 5 → steps/s ≈ 1,600 (±10%); batchStep
off → behaves like one env (steps/s ≈ 200).

---

### Curriculum Scheduler (`curriculum-scheduler` → new kind `curriculum`, wave 3)

Sits before the Environment or Agent and adjusts task difficulty over
episodes: easy tasks first, harder later, based on a progress schedule.
Controls `difficultyPct` (0→100) that the Environment reads to scale
`maxEpisodeSteps`, reward sparsity, or obstacle density.

**Config:** `startDifficultyPct` (0), `endDifficultyPct` (100),
`curriculumEpisodes` (1000 - episodes over which to ramp), `updateEvery`
(1 - episodes per difficulty increment).

**Behaviour:** engine `serve`, capacity 256, queue 256, non-blocking passthru.
Counts `episodesSeen` as episodes the Environment downstream reports finished
(amended 2026-12-18: not requests, which are steps); the Environment applies
the difficulty as its episode horizon, `ceil(maxEpisodeSteps × difficultyPct/100)`
(**assumption**: horizon curriculum). On admit: `progress = clamp01(episodesSeen /
curriculumEpisodes)`; `difficultyPct = start + (end - start) × progress`;
attach `difficultyPct` to the request context so downstream Environment/Agent
reads it; return `'passthru'`. `decorateStats`: `currentDifficultyPct`,
`episodesScheduled`.

**Readout:** Primary: current difficulty %. Beside it: episodes/s and ramp
progress. Spark: difficulty %.

**Calculation:** `difficultyPct = startDifficultyPct + (endDifficultyPct -
startDifficultyPct) × min(1, episodesSeen / curriculumEpisodes)`. Linear
ramp; other schedules (cosine, step) are learning-text options.

**Learning seed.** "Curriculum keeps the agent in its zone of proximal
development - too easy wastes compute, too hard yields zero reward signal."

**Acceptance tests.** curriculumEpisodes 1000 at 10 rps → after 500 episodes
difficulty ≈ 50%; after 1000 → 100%; never exceeds endDifficultyPct.

---

### Self-Play Arena (`self-play-arena` → new kind `selfplay`, wave 3)

Pits an agent against a previous version of itself (or a fixed opponent
pool). Each match is an episode; the winner gets +1 reward, loser -1 (or 0
for draw). The arena holds a roster of opponent checkpoints and samples one
per match. Used to close the RL loop: Trainer produces new checkpoints,
Arena tests them.

**Config:** `matchMs` (200 - **assumption**, duration of one match),
`opponentPoolSize` (5), `winReward` (1), `drawReward` (0), `eloStart` (1500).

**Behaviour:** engine `serve`, capacity 16, queue 128, `blocksOnDownstream:
false`. On admit: sample an opponent from the pool, simulate one match for
`matchMs`, sample win/draw/loss (50/25/25 default unless `winProbPct` set),
book `winReward`/`drawReward`/`-winReward`, update the agent's running ELO,
return `'downstream'` so the result goes to Replay Buffer or Trainer.
`decorateStats`: `matchesPerS`, `winRate`, `currentElo`.

**Readout:** Primary: current ELO. Beside it: win rate and matches/s. Spark:
ELO.

**Calculation:** ELO update per match: `newElo = oldElo + K × (actual -
expected)`, `expected = 1 / (1 + 10^((oppElo - myElo)/400))`, K = 32
(assumption). `winRate = wins / matches`.

**Learning seed.** "Self-play generates an auto-curriculum: as the agent
improves, its opponents improve, so the difficulty always matches the
learner."

**Acceptance tests.** winProbPct 100 → win rate 100%, ELO climbs; winProbPct
0 → win rate 0%, ELO falls; matchMs 200 at 1 rps → matches/s ≈ 1.

---

### Reward Shaper (`reward-shaper` → new kind `rewardshaper`, wave 3)

Converts sparse environment rewards (e.g. +1 only at episode end) into denser
shaped rewards so the agent gets learning signal every step. Adds potential
based on progress (distance to goal, sub-task completion) while preserving
the optimal policy (potential-based shaping theorem).

**Config:** `shapingMode` select `off|potential|countBased` (potential),
`potentialScale` (1.0 - **assumption**), `stepPenalty` (0.01 - small cost per
step to encourage speed), `sparseReward` (1.0 - terminal reward).

**Behaviour:** engine `serve`, capacity 64, queue 512, non-blocking passthru.
On admit: read incoming reward from context (the Environment upstream's step
reward; `sparseReward` when there is none); if `potential`, add
`potentialScale × progressDelta`, where Φ = fraction of the episode horizon
done (0 without an Environment); if `countBased`, add the exploration bonus
`potentialScale / √visits(key)` (amended 2026-12-18);
subtract `stepPenalty`; book the shaped reward; forward the original request
with the shaped reward attached; return `'passthru'`. `decorateStats`:
`shapedRewardMean`, `sparseToShapedRatio`.

**Readout:** Primary: mean shaped reward. Beside it: shaped/s and step
penalty/s. Spark: shaped reward.

**Calculation:** `shapedReward = rawReward + potentialScale × (Φ(s') - Φ(s))
- stepPenalty`, where Φ is a progress potential (e.g. negative distance to
goal). Potential-based shaping preserves the optimal policy (Ng et al.,
1999 - cited as learning text, no engine constant).

**Learning seed.** "Shaping converts a rare terminal reward into a per-step
signal; done badly it creates reward hacking - the knob pair
(potentialScale, stepPenalty) is the whole trade-off."

**Acceptance tests.** shapingMode off → shaped == raw; stepPenalty 0.01 at
500 steps → -5 total penalty; potentialScale 0 → no shaping, only step
penalty.

---

## 16.26 Full list of newly added components (not yet in code)

All components below are **specifications only** - none exist in
`src/vendor/sim/sim/behaviour-ai.ts` or `src/lib/registry.ts` yet. Each
requires the §16.1 touchpoint checklist (types, presets, behaviour module,
Canvas `readoutFor`, `nodeVisuals`, registry entry, topology mapping,
Workspace inspector branch, tests) before it renders on the canvas.

| # | Canvas block | Registry type | Vendor kind | Family | Category | Role |
|---|---|---|---|---|---|---|
| 1 | Continuous Batcher | `continuous-batcher` | `batch` | Inference | AI Inference | Groups requests into GPU batches |
| 2 | KV Cache Manager | `kv-cache-manager` | `kvcache` | Inference | AI Inference | Paged KV blocks, eviction, prefix residency |
| 3 | Speculative Decoder | `speculative-decoder` | `specdecode` | Inference | AI Inference | Draft + target model, accept/reject tokens |
| 4 | Prompt Compressor | `prompt-compressor` | `compress` | Inference | AI Inference | Shrinks prompts before inference |
| 5 | Model Router | `model-router` | `modelrouter` | Inference | AI Inference | Easy/hard traffic split across models |
| 6 | RL Environment | `rl-environment` | `env` | RL | AI Training & RL | Single-agent step, reward, done |
| 7 | Agent / Policy | `agent` | `agent` | RL | AI Inference | Chooses actions, blocks on env |
| 8 | Reward Model | `reward-model` | `rewardmodel` | RL | AI Training & RL | Scores state/action into scalar reward |
| 9 | Experience Replay Buffer | `replay-buffer` | `replay` | RL | Messaging | Random minibatch sampling for trainer |
| 10 | RL Trainer / PPO | `rl-trainer` | `rltrainer` | RL | AI Training & RL | GPU training job, detached checkpoints |
| 11 | Multi-agent Environment | `multi-agent-env` | `menv` | RL | AI Training & RL | n agents, shared env, joint reward |
| 12 | Vectorized Environment | `vectorized-env` | `venv` | RL | AI Training & RL | Parallel env copies, batched steps |
| 13 | Curriculum Scheduler | `curriculum-scheduler` | `curriculum` | RL | AI Training & RL | Ramps difficulty over episodes |
| 14 | Self-Play Arena | `self-play-arena` | `selfplay` | RL | AI Training & RL | Agent vs past self, ELO tracking |
| 15 | Reward Shaper | `reward-shaper` | `rewardshaper` | RL | AI Training & RL | Dense reward from sparse terminal reward |

**Already implemented in code (for context, not part of this list):** inference-service, embedding-model, retriever, reranker, guardrails, evals, observability, pii-redaction, human-review, fine-tuning.

---

## 16.27 Canvas composition diagram and how calculations flow

The canvas is a directed graph. Requests/traffic enter at a **Client**, flow
through edges, and each node applies its behaviour on admission (§0 shared
mechanics: admission → slots/queues → service → downstream dispatch). Below
is a representative applied-AI + RL canvas, then the per-component
calculations.

### Example canvas: RAG + RLHF self-play loop

```
Client
  │
  ▼
[Model Router] ── easy ──▶ [Inference Service: small model]
  │
  └── hard ──▶ [Inference Service: large model]
                   │
                   ▼
             [Guardrails] ──▶ [Reward Model] ──▶ [Replay Buffer]
                                   ▲            │
                                   │            ▼
                            [Prompt Compressor] [RL Trainer]
                                   │            │
                                   ▼            ▼
                              [Inference Service] [KV Cache Manager]
                                   │            │
                                   ▼            ▼
                              [RL Environment] ◀── [Multi-agent Env]
                                   │
                                   ▼
                              [Agent / Policy]
                                   │
                                   ▼
                              [Self-Play Arena]
                                   │
                                   ▼
                              [Reward Shaper]
                                   │
                                   ▼
                              [Vectorized Env]
                                   │
                                   ▼
                              [Curriculum Scheduler]
```

**Flow:** Client → Model Router (easy/hard split) → Inference (small or large)
→ Guardrails → Reward Model → Replay Buffer → RL Trainer (updates policy) →
Agent → RL Environment (steps, returns reward) → Reward Shaper (densifies
reward) → back into Replay Buffer / Self-Play Arena (agent vs past self,
tracks ELO) → Vectorized Env (parallel collection) → Curriculum Scheduler
(ramps difficulty). KV Cache Manager sits beside the inference services
tracking block residency.

### Per-component calculation summary

| Component | Core formula | Units | Source label |
|---|---|---|---|
| Continuous Batcher | `released = min(buffered, maxBatchSize)` when full; else wait `maxWaitMs` | req/s, ms | assumption |
| KV Cache Manager | `maxBlocks = floor(poolGiB × 2³⁰ / (blockTokens × kvBytesPerToken))`; `blocksNeed = ceil((prompt+output)/blockTokens)` | blocks | derived (§16.3) |
| Speculative Decoder | `tokensPerStep = draftK × accRate + 1`; `stepMs = max(draft,target) + rejected × rollback`; `tok/s = tokensPerStep/stepMs × 1000` | tok/s | assumption (3.55× anchor batch-1) |
| Prompt Compressor | `compressed = max(minPrompt, floor(prompt × ratio))`; `saved = prompt - compressed`; `costMs = prompt × compressMsPerTok` | tokens, ms | assumption |
| Model Router | `meanRouteMs = easyShare × easyLat + hardShare × hardLat`; split = edge weight ratio | ms, % | assumption |
| RL Environment | reward = sparse ? (done ? ±1 : 0) : normal(mean,std); `done` at `maxEpisodeSteps` | reward, steps | assumption |
| Agent / Policy | `epsilon-greedy roll`; blocks on env; return accumulates per key | return, steps | assumption |
| Reward Model | `score = rewardBias + normal(0,1)`; always forwards | score | assumption |
| Replay Buffer | shed when `buffered ≥ capacity`; trainer samples `batchSize` random | transitions | message-queue substrate (§8) |
| RL Trainer / PPO | `jobMs = batch × tokensPerSample × epochs / (tokPerSecPerGpu × gpuSlots) × 1000`; `cost = tokens × epochs × price / 1e6` | ms, $ | assumption |
| Multi-agent Env | simultaneous: `stepCost = stepMs`; round-robin: `stepMs × nAgents`; shared reward broadcast | ms, reward | assumption |
| Vectorized Env | `steps/s = nEnvs × 1000 / stepMs`; ideal speedup = `nEnvs` | steps/s | assumption |
| Curriculum Scheduler | `difficulty = start + (end-start) × min(1, episodes / curriculumEpisodes)` | % | assumption |
| Self-Play Arena | `ELO_new = ELO + 32 × (actual - expected)`; `expected = 1/(1+10^((opp-my)/400))` | ELO | assumption (K=32) |
| Reward Shaper | `shaped = raw + scale × (Φ(s')-Φ(s)) - stepPenalty` | reward | assumption (potential-based) |

### How they are calculated on canvas

Every component reads its config live from the inspector (no Buildsys-side
number adjustments). Numbers on cards come only from the engine snapshot/tally:

- **Admission:** every arriving request/transition/job rolls its classification
  unconditionally at admission (deterministic given seed), then either `serve`,
  `passthru`, `handled`, `shed`, or `reject`.
- **Service time:** each kind computes duration from its formula (e.g. trainer
  job ms, env step ms, speculative step ms) via `addServiceDelay` over a
  `serviceMs: 0` base so the computed duration is the whole service.
- **Slots/queues:** blocking kinds (`agent`, `rl-trainer`) hold slots from
  start until downstream resolves; non-blocking kinds (`env`, `replay`,
  `rewardshaper`) release at service end.
- **Faults:** crash kills engine queues; self-managed pools (replay buffer,
  kv-cache manager) drip through; pause parks arrivals at the door.
- **Readouts:** primary/secondary/spark values come from `decorateStats` counters
  (rates per second, means, occupancy) plus the tally's batch "Last simulation"
  line.

### What is unmeasured (labelled in inspector hints)

All absolute hardware/price numbers above (`stepMs`, `matchMs`, `draftLatencyMs`,
`compressMsPerTok`, `tokPerSecPerGpu`, `pricePer1M`, K=32 ELO, acceptanceRate,
compressionRatio, etc.) are **assumption/unmeasured** sliders carrying a
source-and-date hint. Durable teaching constants are formulas and relative
effects (e.g. KV pool divides concurrency, potential-based shaping preserves
optimal policy, ELO update rule). Before teaching, re-source the sliders from
primary pages; until then they stay labelled unmeasured.
