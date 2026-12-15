"use client";

/* Vendored from @fancy/gravity (shadcn registry). Lint rules below are
   upstream patterns (random ids, forward-declared callbacks, poly-decomp
   require) that are safe in this physics-loop component. */
/* eslint-disable react-hooks/purity, react-hooks/immutability, @typescript-eslint/no-require-imports */

import {
  createContext,
  forwardRef,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
} from "react"
import { calculatePosition } from "@/utils/calculate-position"
import { parsePathToVertices } from "@/utils/svg-path-to-vertices"
import { debounce } from "lodash"
import Matter, {
  Bodies,
  Common,
  Constraint,
  Engine,
  Events,
  Mouse,
  MouseConstraint,
  Query,
  Render,
  Runner,
  World,
} from "matter-js"

import { cn } from "@/lib/utils"

type GravityProps = {
  children: ReactNode
  debug?: boolean
  gravity?: { x: number; y: number }
  resetOnResize?: boolean
  grabCursor?: boolean
  addTopWall?: boolean
  autoStart?: boolean
  className?: string
  /** Pipeline links between MatterBody ids, drawn as wires and solved as soft constraints. */
  connections?: Array<readonly [string, string]>
}

type PhysicsBody = {
  element: HTMLElement
  body: Matter.Body
  props: MatterBodyProps
  width: number
  height: number
}

type MatterBodyProps = {
  /** Stable id used by Gravity `connections`. Defaults to a generated id. */
  id?: string
  children: ReactNode
  matterBodyOptions?: Matter.IBodyDefinition
  isDraggable?: boolean
  bodyType?: "rectangle" | "circle" | "svg"
  sampleLength?: number
  x?: number | string
  y?: number | string
  angle?: number
  className?: string
}

export type GravityRef = {
  start: () => void
  stop: () => void
  reset: () => void
}

const GravityContext = createContext<{
  registerElement: (
    id: string,
    element: HTMLElement,
    props: MatterBodyProps
  ) => void
  unregisterElement: (id: string) => void
} | null>(null)

export const MatterBody = ({
  id: propId,
  children,
  className,
  matterBodyOptions = {
    friction: 0.1,
    restitution: 0.1,
    density: 0.001,
    isStatic: false,
  },
  bodyType = "rectangle",
  isDraggable = true,
  sampleLength = 15,
  x = 0,
  y = 0,
  angle = 0,
  ...props
}: MatterBodyProps) => {
  const elementRef = useRef<HTMLDivElement>(null)
  const generatedId = useId().replace(/[^a-zA-Z0-9]/g, "")
  const id = propId ?? generatedId
  const context = useContext(GravityContext)

  useEffect(() => {
    if (!elementRef.current || !context) return
    context.registerElement(id, elementRef.current, {
      children,
      matterBodyOptions,
      bodyType,
      sampleLength,
      isDraggable,
      x,
      y,
      angle,
      ...props,
    })

    return () => context.unregisterElement(id)
    // Register once per id: re-running on every parent render would
    // unregister/re-register bodies and teleport the pile back to spawn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  return (
    <div
      ref={elementRef}
      className={cn(
        "absolute",
        className,
        isDraggable && "pointer-events-none"
      )}
    >
      {children}
    </div>
  )
}

const Gravity = forwardRef<GravityRef, GravityProps>(
  (
    {
      children,
      debug = false,
      gravity = { x: 0, y: 1 },
      grabCursor = true,
      resetOnResize = true,
      addTopWall = true,
      autoStart = true,
      className,
      connections,
      ...props
    },
    ref
  ) => {
    const canvas = useRef<HTMLDivElement>(null)
    const svgRef = useRef<SVGSVGElement>(null)
    const engine = useRef(Engine.create({ enableSleeping: true, positionIterations: 8, velocityIterations: 6 }))
    const render = useRef<Render>(undefined)
    const runner = useRef<Runner>(undefined)
    const bodiesMap = useRef(new Map<string, PhysicsBody>())
    const connectionsRef = useRef<Array<readonly [string, string]>>(connections ?? [])
    const constraintsRef = useRef<Matter.Constraint[]>([])
    const frameId = useRef<number>(undefined)
    const mouseConstraint = useRef<Matter.MouseConstraint>(undefined)
    const mouseDown = useRef(false)
    const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 })

    const isRunning = useRef(false)

    // Rebuild pipeline constraints (canvas-style wires) from the current
    // connections list. Dragging one body pulls its connected neighbours.
    const syncConnections = useCallback(() => {
      for (const constraint of constraintsRef.current) {
        World.remove(engine.current.world, constraint)
      }
      constraintsRef.current = []
      for (const [aId, bId] of connectionsRef.current) {
        const a = bodiesMap.current.get(aId)
        const b = bodiesMap.current.get(bId)
        if (!a || !b) continue
        const length = Math.max(
          60,
          Math.hypot(b.body.position.x - a.body.position.x, b.body.position.y - a.body.position.y),
        )
        const constraint = Constraint.create({
          bodyA: a.body,
          bodyB: b.body,
          length,
          stiffness: 0.55,
          damping: 0.18,
          render: { visible: false },
        })
        World.add(engine.current.world, constraint)
        constraintsRef.current.push(constraint)
      }
    }, [])

    useEffect(() => {
      connectionsRef.current = connections ?? []
      syncConnections()
    }, [connections, syncConnections])

    // Register Matter.js body in the physics world
    const registerElement = useCallback(
      (id: string, element: HTMLElement, props: MatterBodyProps) => {
        if (!canvas.current) return
        const width = element.offsetWidth
        const height = element.offsetHeight
        const canvasRect = canvas.current!.getBoundingClientRect()

        const angle = (props.angle || 0) * (Math.PI / 180)

        const x = calculatePosition(props.x, canvasRect.width, width)
        const y = calculatePosition(props.y, canvasRect.height, height)

        let body
        if (props.bodyType === "circle") {
          const radius = Math.max(width, height) / 2
          body = Bodies.circle(x, y, radius, {
            ...props.matterBodyOptions,
            angle: angle,
            render: {
              fillStyle: debug ? "#888888" : "#00000000",
              strokeStyle: debug ? "#333333" : "#00000000",
              lineWidth: debug ? 3 : 0,
            },
          })
        } else if (props.bodyType === "svg") {
          const paths = element.querySelectorAll("path")
          const vertexSets: Matter.Vector[][] = []

          paths.forEach((path) => {
            const d = path.getAttribute("d")
            const p = parsePathToVertices(d!, props.sampleLength)
            vertexSets.push(p)
          })

          body = Bodies.fromVertices(x, y, vertexSets, {
            ...props.matterBodyOptions,
            angle: angle,
            render: {
              fillStyle: debug ? "#888888" : "#00000000",
              strokeStyle: debug ? "#333333" : "#00000000",
              lineWidth: debug ? 3 : 0,
            },
          })
        } else {
          // @ts-expect-error matterBodyOptions chamfer is nullable in IBodyDefinition
          body = Bodies.rectangle(x, y, width, height, {
            ...props.matterBodyOptions,
            angle: angle,
            render: {
              fillStyle: debug ? "#888888" : "#00000000",
              strokeStyle: debug ? "#333333" : "#00000000",
              lineWidth: debug ? 3 : 0,
            },
          })
        }

        if (body) {
          World.add(engine.current.world, [body])
          bodiesMap.current.set(id, { element, body, props, width, height })
          syncConnections()
        }
      },
      [debug]
    )

    // Unregister Matter.js body from the physics world
    const unregisterElement = useCallback((id: string) => {
      const body = bodiesMap.current.get(id)
      if (body) {
        World.remove(engine.current.world, body.body)
        bodiesMap.current.delete(id)
        constraintsRef.current = constraintsRef.current.filter((constraint) => {
          if (constraint.bodyA === body.body || constraint.bodyB === body.body) {
            World.remove(engine.current.world, constraint)
            return false
          }
          return true
        })
      }
    }, [])

    // Keep react elements in sync with the physics world.
    // Bodies never rotate past ±45°: normalize the angle each frame and
    // clamp it, zeroing spin when the cap is hit so chips settle readable.
    const updateElements = useCallback(() => {
      bodiesMap.current.forEach(({ element, body, width, height }) => {
        const { x, y } = body.position
        // Cap speed so collision resolution can never launch a body out
        // of the container (tunnelling past the walls).
        const speed = Math.hypot(body.velocity.x, body.velocity.y)
        if (speed > 9) {
          Matter.Body.setVelocity(body, {
            x: (body.velocity.x / speed) * 9,
            y: (body.velocity.y / speed) * 9,
          })
        }
        const maxAngle = (45 * Math.PI) / 180
        let normalized = body.angle % (Math.PI * 2)
        if (normalized > Math.PI) normalized -= Math.PI * 2
        if (normalized > maxAngle || normalized < -maxAngle) {
          body.angle = Math.max(-maxAngle, Math.min(maxAngle, normalized))
          Matter.Body.setAngularVelocity(body, 0)
        }
        const rotation = body.angle * (180 / Math.PI)

        element.style.transform = `translate3d(${
          x - width / 2
        }px, ${y - height / 2}px, 0) rotate(${rotation}deg)`
      })

      // Pipeline wires follow their bodies each frame.
      const lines = svgRef.current?.querySelectorAll("line")
      if (lines) {
        connectionsRef.current.forEach(([aId, bId], i) => {
          const line = lines[i]
          const a = bodiesMap.current.get(aId)?.body
          const b = bodiesMap.current.get(bId)?.body
          if (!line || !a || !b) return
          line.setAttribute("x1", String(a.position.x))
          line.setAttribute("y1", String(a.position.y))
          line.setAttribute("x2", String(b.position.x))
          line.setAttribute("y2", String(b.position.y))
        })
      }

      frameId.current = requestAnimationFrame(updateElements)
    }, [])

    const initializeRenderer = useCallback(() => {
      if (!canvas.current) return

      const height = canvas.current.offsetHeight
      const width = canvas.current.offsetWidth

      Common.setDecomp(require("poly-decomp"))

      engine.current.gravity.x = gravity.x
      engine.current.gravity.y = gravity.y

      render.current = Render.create({
        element: canvas.current,
        engine: engine.current,
        options: {
          width,
          height,
          wireframes: false,
          background: "#00000000",
        },
      })

      const mouse = Mouse.create(render.current.canvas)
      mouseConstraint.current = MouseConstraint.create(engine.current, {
        mouse: mouse,
        constraint: {
          stiffness: 0.2,
          render: {
            visible: debug,
          },
        },
      })

      // Add walls (thick, so fast bodies cannot tunnel through)
      const walls = [
        // Floor
        Bodies.rectangle(width / 2, height + 30, width, 60, {
          isStatic: true,
          friction: 1,
          render: {
            visible: debug,
          },
        }),

        // Right wall
        Bodies.rectangle(width + 30, height / 2, 60, height, {
          isStatic: true,
          friction: 1,
          render: {
            visible: debug,
          },
        }),

        // Left wall
        Bodies.rectangle(-30, height / 2, 60, height, {
          isStatic: true,
          friction: 1,
          render: {
            visible: debug,
          },
        }),
      ]

      const topWall = addTopWall
        ? Bodies.rectangle(width / 2, -30, width, 60, {
            isStatic: true,
            friction: 1,
            render: {
              visible: debug,
            },
          })
        : null

      if (topWall) {
        walls.push(topWall)
      }

      const touchingMouse = () =>
        Query.point(
          engine.current.world.bodies,
          mouseConstraint.current?.mouse.position || { x: 0, y: 0 }
        ).length > 0

      if (grabCursor) {
        Events.on(engine.current, "beforeUpdate", (event) => {
          if (canvas.current) {
            if (!mouseDown.current && !touchingMouse()) {
              canvas.current.style.cursor = "default"
            } else if (touchingMouse()) {
              canvas.current.style.cursor = mouseDown.current
                ? "grabbing"
                : "grab"
            }
          }
        })

        canvas.current.addEventListener("mousedown", (event) => {
          mouseDown.current = true

          if (canvas.current) {
            if (touchingMouse()) {
              canvas.current.style.cursor = "grabbing"
            } else {
              canvas.current.style.cursor = "default"
            }
          }
        })
        canvas.current.addEventListener("mouseup", (event) => {
          mouseDown.current = false

          if (canvas.current) {
            if (touchingMouse()) {
              canvas.current.style.cursor = "grab"
            } else {
              canvas.current.style.cursor = "default"
            }
          }
        })
      }

      World.add(engine.current.world, [mouseConstraint.current, ...walls])

      render.current.mouse = mouse

      runner.current = Runner.create()
      Render.run(render.current)
      updateElements()
      runner.current.enabled = false

      if (autoStart) {
        runner.current.enabled = true
        startEngine()
      }
    }, [updateElements, debug, autoStart])

    // Clear the Matter.js world
    const clearRenderer = useCallback(() => {
      if (frameId.current) {
        cancelAnimationFrame(frameId.current)
      }

      if (mouseConstraint.current) {
        World.remove(engine.current.world, mouseConstraint.current)
      }

      if (render.current) {
        Mouse.clearSourceEvents(render.current.mouse)
        Render.stop(render.current)
        render.current.canvas.remove()
      }

      if (runner.current) {
        Runner.stop(runner.current)
      }

      if (engine.current) {
        World.clear(engine.current.world, false)
        Engine.clear(engine.current)
      }

      bodiesMap.current.clear()
      constraintsRef.current = []
    }, [])

    const handleResize = useCallback(() => {
      if (!canvas.current || !resetOnResize) return

      const newWidth = canvas.current.offsetWidth
      const newHeight = canvas.current.offsetHeight

      setCanvasSize({ width: newWidth, height: newHeight })

      // Clear and reinitialize
      clearRenderer()
      initializeRenderer()
    }, [clearRenderer, initializeRenderer, resetOnResize])

    const startEngine = useCallback(() => {
      if (runner.current) {
        runner.current.enabled = true

        Runner.run(runner.current, engine.current)
      }
      if (render.current) {
        Render.run(render.current)
      }
      frameId.current = requestAnimationFrame(updateElements)
      isRunning.current = true
    }, [updateElements, canvasSize])

    const stopEngine = useCallback(() => {
      if (!isRunning.current) return

      if (runner.current) {
        Runner.stop(runner.current)
      }
      if (render.current) {
        Render.stop(render.current)
      }
      if (frameId.current) {
        cancelAnimationFrame(frameId.current)
      }
      isRunning.current = false
    }, [])

    const reset = useCallback(() => {
      stopEngine()
      bodiesMap.current.forEach(({ element, body, props }) => {
        body.angle = props.angle || 0

        const x = calculatePosition(
          props.x,
          canvasSize.width,
          element.offsetWidth
        )
        const y = calculatePosition(
          props.y,
          canvasSize.height,
          element.offsetHeight
        )
        body.position.x = x
        body.position.y = y
      })
      updateElements()
      handleResize()
    }, [])

    useImperativeHandle(
      ref,
      () => ({
        start: startEngine,
        stop: stopEngine,
        reset,
      }),
      [startEngine, stopEngine]
    )

    useEffect(() => {
      if (!resetOnResize) return

      const debouncedResize = debounce(handleResize, 500)
      window.addEventListener("resize", debouncedResize)

      return () => {
        window.removeEventListener("resize", debouncedResize)
        debouncedResize.cancel()
      }
    }, [handleResize, resetOnResize])

    useEffect(() => {
      initializeRenderer()
      return clearRenderer
    }, [initializeRenderer, clearRenderer])

    return (
      <GravityContext.Provider value={{ registerElement, unregisterElement }}>
        <div
          ref={canvas}
          className={cn(className, "absolute top-0 left-0 w-full h-full")}
          {...props}
        >
          <svg
            ref={svgRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 h-full w-full"
          >
            {(connections ?? []).map(([aId, bId], i) => (
              <line
                key={`${aId}-${bId}`}
                data-connection={i}
                stroke="var(--color-text-secondary)"
                strokeWidth={1.5}
                strokeLinecap="round"
                opacity={0.55}
              />
            ))}
          </svg>
          {children}
        </div>
      </GravityContext.Provider>
    )
  }
)

Gravity.displayName = "Gravity"
export default Gravity
