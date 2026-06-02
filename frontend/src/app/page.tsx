"use client"

import React, { useState, useEffect, useRef } from "react"
import { 
  Send, 
  Upload, 
  FileText, 
  Image as ImageIcon, 
  Music, 
  Video, 
  Settings, 
  Layers, 
  Cpu, 
  Database,
  Mic,
  Activity,
  CheckCircle,
  AlertCircle,
  HelpCircle,
  Plus,
  Trash2
} from "lucide-react"

import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import remarkMath from "remark-math"
import rehypeKatex from "rehype-katex"

interface Message {
  role: "user" | "assistant"
  content: string
  error?: boolean
  retrievedContext?: {
    chunks?: any[]
    entities?: any[]
    relationships?: any[]
    modalities?: any[]
  }
}

interface IngestedFile {
  name: string
  type: string
  status: "processing" | "completed" | "failed"
  message?: string
  id: string
}

interface GraphNode {
  id: string
  label: string
  type: "document" | "chunk" | "entity" | "modality"
  x: number
  y: number
  vx: number
  vy: number
  details?: string
  entityType?: string
}

interface GraphLink {
  source: string
  target: string
  label?: string
  details?: string
}

interface GraphViewport {
  x: number
  y: number
  scale: number
}

const normalizeMathMarkdown = (content: string) =>
  content
    .replace(/\\\[((?:.|\n)*?)\\\]/g, (_, expr: string) => `\n$$\n${expr.trim()}\n$$\n`)
    .replace(/\\\(((?:.|\n)*?)\\\)/g, (_, expr: string) => `$${expr.trim()}$`)

export default function ChatbotApp() {
  // Config state
  const [provider, setProvider] = useState<string>("openrouter")
  const [model, setModel] = useState<string>("openai/gpt-4o-mini")
  const [whisperModel, setWhisperModel] = useState<string>("whisper-large-v3")
  const [temperature, setTemperature] = useState<number>(0.7)
  const [topK, setTopK] = useState<number>(5)
  const [embeddingModel, setEmbeddingModel] = useState<string>("openai/text-embedding-3-large")


  // API Status & Options
  const [healthStatus, setHealthStatus] = useState<any>(null)
  const [providers, setProviders] = useState<any>({
    openrouter: { name: "OpenRouter", models: ["openai/gpt-4o-mini"] },
    gemini: { name: "Google Gemini", models: ["gemini-3.5-flash"] }
  })
  
  // App UI State
  const [query, setQuery] = useState<string>("")
  const [isListening, setIsListening] = useState<boolean>(false)
  const [speechSupported, setSpeechSupported] = useState<boolean>(true)
  const [speechStatus, setSpeechStatus] = useState<string>("")
  const [messages, setMessages] = useState<Message[]>([
    {
      role: "assistant",
      content: "Hello! I am Kietnehi Chatbot, your Multimodal GraphRAG AI Architect. Upload your documents, images, audio, or video files, and I'll build a semantic Knowledge Graph in Neo4j to query and answer your questions with perfect reference. How can I help you today?"
    }
  ])
  const [files, setFiles] = useState<IngestedFile[]>([])
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([])

  const fetchDocuments = async () => {
    try {
      const resp = await fetch("http://localhost:8000/documents")
      if (resp.ok) {
        const data = await resp.json()
        const mappedFiles: IngestedFile[] = data.map((d: any) => ({
          id: d.id,
          name: d.name,
          type: d.name.split(".").pop() || d.type || "txt",
          status: "completed",
          message: "Active node structure."
        }))
        setFiles(prev => {
          const currentById = new Map(prev.map(file => [file.id, file]))
          return mappedFiles.map(file => {
            const current = currentById.get(file.id)
            if (current?.status === "processing" || current?.status === "failed") {
              return current
            }
            return file
          })
        })
        setSelectedDocIds(prev => {
          // If no previous selection, select all. Otherwise preserve valid ones.
          if (prev.length === 0) {
            return mappedFiles.map(f => f.id)
          }
          return prev.filter(id => mappedFiles.some(f => f.id === id))
        })
      }
    } catch (err) {
      console.error("Failed to fetch documents from database", err)
    }
  }

  const fetchIngestStatus = async (docId: string) => {
    const resp = await fetch(`http://localhost:8000/ingest/${docId}/status`)
    if (!resp.ok) {
      throw new Error(`Failed to fetch ingest status for ${docId}`)
    }
    return resp.json()
  }

  useEffect(() => {
    fetchDocuments()
  }, [])

  useEffect(() => {
    const processingFiles = files.filter(file => file.status === "processing" && file.id)
    if (!processingFiles.length) return

    const pollStatuses = async () => {
      const updates = await Promise.allSettled(
        processingFiles.map(async file => ({
          id: file.id,
          ...(await fetchIngestStatus(file.id))
        }))
      )

      let shouldRefreshDocuments = false

      setFiles(prev =>
        prev.map(file => {
          const update = updates.find(
            result => result.status === "fulfilled" && result.value.id === file.id
          )
          if (!update || update.status !== "fulfilled") {
            return file
          }

          const nextStatus = update.value.status as IngestedFile["status"]
          if (nextStatus === "completed") {
            shouldRefreshDocuments = true
          }

          return {
            ...file,
            id: update.value.document_id || file.id,
            status: nextStatus,
            message: update.value.message || file.message
          }
        })
      )

      if (shouldRefreshDocuments) {
        fetchDocuments()
      }
    }

    pollStatuses()
    const intervalId = setInterval(pollStatuses, 3000)
    return () => clearInterval(intervalId)
  }, [files])

  // Live Graph Synchronization based on selected files
  useEffect(() => {
    const syncActiveGraph = async () => {
      if (selectedDocIds.length === 0) {
        setActiveGraph({ nodes: [], links: [] })
        return
      }

      try {
        const resp = await fetch("http://localhost:8000/graph", {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            document_ids: selectedDocIds
          })
        })
        if (resp.ok) {
          const graphData = await resp.json()
          const parsed = parseGraphData(graphData)
          setActiveGraph(parsed)
        }
      } catch (err) {
        console.error("Failed to sync active graph", err)
      }
    }

    syncActiveGraph()
  }, [selectedDocIds])

  const handleDeleteDocument = async (docId: string, e: React.MouseEvent) => {
    e.stopPropagation()
    if (!confirm("Are you sure you want to permanently delete this document and all its associated nodes/links from the Neo4j Knowledge Graph?")) return

    try {
      const resp = await fetch(`http://localhost:8000/documents/${docId}`, {
        method: "DELETE"
      })
      if (resp.ok) {
        alert("Document and associated nodes deleted successfully!")
        fetchDocuments()
      } else {
        const data = await resp.json()
        alert(`Failed to delete document: ${data.detail || "Unknown error"}`)
      }
    } catch (err) {
      console.error("Error deleting document", err)
      alert("Error deleting document from database.")
    }
  }

  const toggleDocSelection = (docId: string) => {
    setSelectedDocIds(prev => 
      prev.includes(docId) 
        ? prev.filter(id => id !== docId) 
        : [...prev, docId]
    )
  }
  
  // Progress states
  const [isUploading, setIsUploading] = useState<boolean>(false)
  const [uploadStatus, setUploadStatus] = useState<string>("")
  const [isGenerating, setIsGenerating] = useState<boolean>(false)

  // Knowledge Graph visualizer states
  const [activeGraph, setActiveGraph] = useState<{ nodes: GraphNode[]; links: GraphLink[] }>({
    nodes: [],
    links: []
  })
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null)
  const [draggedNode, setDraggedNode] = useState<string | null>(null)
  const [graphViewport, setGraphViewport] = useState<GraphViewport>({ x: 0, y: 0, scale: 1 })
  const [isPanningGraph, setIsPanningGraph] = useState<boolean>(false)

  // Refs
  const chatEndRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const graphSvgRef = useRef<SVGSVGElement>(null)
  const graphPanStartRef = useRef<{ x: number; y: number } | null>(null)
  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const mediaStreamRef = useRef<MediaStream | null>(null)
  const audioChunksRef = useRef<Blob[]>([])

  // Auto-scroll chat
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [messages])

  useEffect(() => {
    if (typeof window === "undefined") return
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setSpeechSupported(false)
    }

    return () => {
      mediaRecorderRef.current?.stop()
      mediaStreamRef.current?.getTracks().forEach(track => track.stop())
    }
  }, [])

  // Fetch health & model configs
  useEffect(() => {
    const fetchConfigs = async () => {
      try {
        const hResp = await fetch("http://localhost:8000/health")
        if (hResp.ok) {
          const hData = await hResp.json()
          setHealthStatus(hData)
        }
        
        const pResp = await fetch("http://localhost:8000/providers")
        if (pResp.ok) {
          const pData = await pResp.json()
          setProviders(pData)
        }
      } catch (err) {
        console.error("Failed to fetch gateway configs", err)
      }
    }
    fetchConfigs()
    const timer = setInterval(fetchConfigs, 10000) // Poll every 10s
    return () => clearInterval(timer)
  }, [])

  // Simple physics loop for force-directed network layout
  useEffect(() => {
    if (!activeGraph.nodes.length) return

    let animationFrameId: number
    const width = 360
    const height = 400

    const updatePhysics = () => {
      setActiveGraph(prev => {
        const nodes = prev.nodes.map(n => ({ ...n }))
        const links = prev.links

        // 1. Repulsion force between all nodes (Coulomb repulsion)
        for (let i = 0; i < nodes.length; i++) {
          for (let j = i + 1; j < nodes.length; j++) {
            const dx = nodes[j].x - nodes[i].x
            const dy = nodes[j].y - nodes[i].y
            const dist = Math.sqrt(dx * dx + dy * dy) || 1
            if (dist < 120) {
              const force = (120 - dist) * 0.04
              const fx = (dx / dist) * force
              const fy = (dy / dist) * force
              nodes[i].vx -= fx
              nodes[i].vy -= fy
              nodes[j].vx += fx
              nodes[j].vy += fy
            }
          }
        }

        // 2. Attraction force along links (Hooke springs)
        links.forEach(link => {
          const s = nodes.find(n => n.id === link.source)
          const t = nodes.find(n => n.id === link.target)
          if (s && t) {
            const dx = t.x - s.x
            const dy = t.y - s.y
            const dist = Math.sqrt(dx * dx + dy * dy) || 1
            const force = (dist - 55) * 0.025
            const fx = (dx / dist) * force
            const fy = (dy / dist) * force
            s.vx += fx
            s.vy += fy
            t.vx -= fx
            t.vy -= fy
          }
        })

        // 3. Friction damping and centering gravity
        nodes.forEach(n => {
          if (n.id === draggedNode) return // Skip dragged node

          const dx = width / 2 - n.x
          const dy = height / 2 - n.y
          n.vx += dx * 0.008
          n.vy += dy * 0.008

          n.vx *= 0.75
          n.vy *= 0.75

          n.x += n.vx
          n.y += n.vy
        })

        return { nodes, links }
      })

      animationFrameId = requestAnimationFrame(updatePhysics)
    }

    updatePhysics()
    return () => cancelAnimationFrame(animationFrameId)
  }, [activeGraph.nodes.length, draggedNode])

  // Drag and drop events
  const handleMouseDown = (nodeId: string, e: React.MouseEvent) => {
    e.stopPropagation()
    setDraggedNode(nodeId)
    e.preventDefault()
  }

  const getGraphPointFromMouse = (clientX: number, clientY: number) => {
    const svg = graphSvgRef.current
    if (!svg) return null

    const rect = svg.getBoundingClientRect()
    const x = (clientX - rect.left - graphViewport.x) / graphViewport.scale
    const y = (clientY - rect.top - graphViewport.y) / graphViewport.scale
    return { x, y }
  }

  const fitGraphToViewport = () => {
    const svg = graphSvgRef.current
    if (!svg || activeGraph.nodes.length === 0) return

    const width = svg.clientWidth
    const height = svg.clientHeight
    if (!width || !height) return

    const xs = activeGraph.nodes.map(node => node.x)
    const ys = activeGraph.nodes.map(node => node.y)
    const minX = Math.min(...xs)
    const maxX = Math.max(...xs)
    const minY = Math.min(...ys)
    const maxY = Math.max(...ys)

    const graphWidth = Math.max(maxX - minX, 1)
    const graphHeight = Math.max(maxY - minY, 1)
    const padding = 48
    const scale = Math.min(
      (width - padding * 2) / graphWidth,
      (height - padding * 2) / graphHeight,
      2
    )
    const safeScale = Math.max(scale, 0.35)

    setGraphViewport({
      scale: safeScale,
      x: width / 2 - ((minX + maxX) / 2) * safeScale,
      y: height / 2 - ((minY + maxY) / 2) * safeScale
    })
  }

  const zoomGraph = (factor: number) => {
    const svg = graphSvgRef.current
    if (!svg) return

    const width = svg.clientWidth
    const height = svg.clientHeight
    const centerX = width / 2
    const centerY = height / 2

    setGraphViewport(prev => {
      const nextScale = Math.min(3, Math.max(0.35, prev.scale * factor))
      const worldX = (centerX - prev.x) / prev.scale
      const worldY = (centerY - prev.y) / prev.scale

      return {
        scale: nextScale,
        x: centerX - worldX * nextScale,
        y: centerY - worldY * nextScale
      }
    })
  }

  const resetGraphViewport = () => {
    setGraphViewport({ x: 0, y: 0, scale: 1 })
  }

  const handleGraphMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
    if (e.target !== e.currentTarget || draggedNode) return
    setIsPanningGraph(true)
    graphPanStartRef.current = { x: e.clientX, y: e.clientY }
  }

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (draggedNode) {
      const point = getGraphPointFromMouse(e.clientX, e.clientY)
      if (!point) return

      setActiveGraph(prev => {
        const nodes = prev.nodes.map(n => {
          if (n.id === draggedNode) {
            return { ...n, x: point.x, y: point.y, vx: 0, vy: 0 }
          }
          return n
        })
        return { ...prev, nodes }
      })
      return
    }

    if (!isPanningGraph || !graphPanStartRef.current) return

    const dx = e.clientX - graphPanStartRef.current.x
    const dy = e.clientY - graphPanStartRef.current.y
    graphPanStartRef.current = { x: e.clientX, y: e.clientY }

    setGraphViewport(prev => ({
      ...prev,
      x: prev.x + dx,
      y: prev.y + dy
    }))
  }

  const handleMouseUp = () => {
    setDraggedNode(null)
    setIsPanningGraph(false)
    graphPanStartRef.current = null
  }

  const handleGraphWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    e.preventDefault()

    const svg = graphSvgRef.current
    if (!svg) return

    const rect = svg.getBoundingClientRect()
    const mouseX = e.clientX - rect.left
    const mouseY = e.clientY - rect.top

    setGraphViewport(prev => {
      const zoomFactor = e.deltaY > 0 ? 0.92 : 1.08
      const nextScale = Math.min(3, Math.max(0.35, prev.scale * zoomFactor))
      const worldX = (mouseX - prev.x) / prev.scale
      const worldY = (mouseY - prev.y) / prev.scale

      return {
        scale: nextScale,
        x: mouseX - worldX * nextScale,
        y: mouseY - worldY * nextScale
      }
    })
  }

  // Parse retrieved Neo4j data into visual nodes and links
  const parseGraphData = (graph: any) => {
    const nodes: GraphNode[] = []
    const links: GraphLink[] = []

    const addNode = (id: string, label: string, type: "document" | "chunk" | "entity" | "modality", details?: string, entityType?: string) => {
      if (nodes.some(n => n.id === id)) return
      nodes.push({
        id,
        label,
        type,
        x: 100 + Math.random() * 160,
        y: 100 + Math.random() * 200,
        vx: 0,
        vy: 0,
        details,
        entityType
      })
    }

    // 1. Chunks
    if (graph.chunks) {
      graph.chunks.forEach((c: any) => {
        const indexStr = c.id.split("_").pop()
        addNode(c.id, `Chunk ${indexStr}`, "chunk", c.text)
      })
    }

    // 2. Entities
    if (graph.entities) {
      graph.entities.forEach((e: any) => {
        addNode(e.name, e.name, "entity", e.description, e.type)
        
        // Semantic cross-reference Chunk to Entity
        if (graph.chunks) {
          graph.chunks.forEach((c: any) => {
            if (c.text.toLowerCase().includes(e.name.toLowerCase())) {
              links.push({ source: c.id, target: e.name })
            }
          })
        }
      })
    }

    // 3. Relationships
    if (graph.relationships) {
      graph.relationships.forEach((r: any) => {
        addNode(r.source, r.source, "entity", `Concept node: ${r.source}`)
        addNode(r.target, r.target, "entity", `Concept node: ${r.target}`)
        
        links.push({
          source: r.source,
          target: r.target,
          label: r.type,
          details: r.description
        })
      })
    }

    // 4. Modalities
    if (graph.modalities) {
      graph.modalities.forEach((m: any) => {
        addNode(m.id, `${m.type.toUpperCase()}: ${m.id.substring(0, 5)}`, "modality", m.caption)
        if (graph.chunks && graph.chunks.length > 0) {
          links.push({ source: graph.chunks[0].id, target: m.id })
        }
      })
    }

    return { nodes, links }
  }

  // Handle LLM Provider switch to reset default model
  const handleProviderChange = (newProvider: string) => {
    setProvider(newProvider)
    if (providers[newProvider]) {
      setModel(providers[newProvider].models[0])
    }
  }

  useEffect(() => {
    if (activeGraph.nodes.length > 0) {
      requestAnimationFrame(() => fitGraphToViewport())
    } else {
      resetGraphViewport()
    }
  }, [activeGraph.nodes.length])

  // Handle file uploads
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const uploadedFile = e.target.files?.[0]
    if (!uploadedFile) return

    setIsUploading(true)
    setUploadStatus("Uploading file to Ingestion Gateway...")

    const formData = new FormData()
    formData.append("file", uploadedFile)
    formData.append("embedding_model", embeddingModel)

    const fileId = Date.now().toString()
    const newFile: IngestedFile = {
      id: fileId,
      name: uploadedFile.name,
      type: uploadedFile.name.split(".").pop() || "txt",
      status: "processing",
      message: "Uploading and processing document chunks..."
    }
    setFiles(prev => [newFile, ...prev])

    try {
      const resp = await fetch("http://localhost:8000/upload", {
        method: "POST",
        body: formData
      })

      if (!resp.ok) throw new Error("Upload failed")

      const data = await resp.json()
      
      setFiles(prev => prev.map(f => f.id === fileId ? {
        ...f,
        status: "processing",
        id: data.document_id || f.id,
        message: "File uploaded! Neo4j Knowledge Graph is building in the background..."
      } : f))

      // Also ensure the doc ID is selected by default
      if (data.document_id) {
        setSelectedDocIds(prev => [...new Set([...prev, data.document_id])])
      }

      setUploadStatus("File uploaded. Background ingestion is running.")
      setTimeout(() => setUploadStatus(""), 3000)


    } catch (err: any) {
      console.error(err)
      setUploadStatus("Upload failed!")
      setFiles(prev => prev.map(f => f.id === fileId ? {
        ...f,
        status: "failed",
        message: "Failed to parse or ingest file content."
      } : f))
      setTimeout(() => setUploadStatus(""), 4000)
    } finally {
      setIsUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ""
    }
  }

  // Send message with SSE Streaming
  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!query.trim() || isGenerating) return

    const userMessageText = query
    setQuery("")
    setIsGenerating(true)
    setSelectedNode(null) // Reset graph details on query

    // Append user message
    setMessages(prev => [...prev, { role: "user", content: userMessageText }])
    // Setup placeholder for assistant message
    setMessages(prev => [...prev, { role: "assistant", content: "" }])

    try {
      const response = await fetch("http://localhost:8000/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          query: userMessageText,
          provider: provider,
          model: model,
          embedding_model: embeddingModel,
          top_k: topK,
          temperature: temperature,
          max_tokens: 1024,
          document_ids: selectedDocIds.length > 0 ? selectedDocIds : null
        })
      })

      if (!response.ok) throw new Error("Connection failed")

      const reader = response.body?.getReader()
      const decoder = new TextDecoder()
      let assistantText = ""

      if (!reader) throw new Error("Stream reader not available")

      // Read SSE stream
      while (true) {
        const { value, done } = await reader.read()
        if (done) break

        const chunkStr = decoder.decode(value)
        const lines = chunkStr.split("\n")

        for (const line of lines) {
          const cleanedLine = line.trim()
          if (!cleanedLine || !cleanedLine.startsWith("data:")) continue

          const dataContent = cleanedLine.replace("data:", "").trim()
          if (dataContent === "[DONE]") continue

          try {
            const dataObj = JSON.parse(dataContent)
            
            // Check if graph metadata is returned
            if (dataObj.type === "metadata" && dataObj.graph) {
              const graphData = parseGraphData(dataObj.graph)
              setActiveGraph(graphData)
            } else if (dataObj.error) {
              assistantText += `\n[Error: ${dataObj.error}]`
            } else if (dataObj.text) {
              assistantText += dataObj.text
            }
            
            setMessages(prev => {
              const updated = [...prev]
              if (updated.length > 0) {
                updated[updated.length - 1] = {
                  ...updated[updated.length - 1],
                  content: assistantText
                }
              }
              return updated
            })

          } catch (jsonErr) {
            // Ignore incomplete chunks
          }
        }
      }

    } catch (err: any) {
      console.error(err)
      setMessages(prev => {
        const updated = [...prev]
        if (updated.length > 0) {
          updated[updated.length - 1] = {
            role: "assistant",
            content: "I encountered an error trying to connect to the backend services. Please verify Docker containers are active.",
            error: true
          }
        }
        return updated
      })
    } finally {
      setIsGenerating(false)
    }
  }

  const triggerFileSelect = () => {
    fileInputRef.current?.click()
  }

  const transcribeRecordedAudio = async (audioBlob: Blob) => {
    const formData = new FormData()
    formData.append("file", audioBlob, "microphone-recording.webm")
    formData.append("model", whisperModel)

    const resp = await fetch("http://localhost:8000/transcribe", {
      method: "POST",
      body: formData
    })

    if (!resp.ok) {
      const errorText = await resp.text()
      throw new Error(errorText || "Whisper transcription failed")
    }

    const data = await resp.json()
    const transcript = (data.text || "").trim()
    if (transcript) {
      setQuery(prev => prev ? `${prev} ${transcript}`.trim() : transcript)
      setSpeechStatus("Transcription complete.")
    } else {
      setSpeechStatus("No speech detected in recording.")
    }
  }

  const stopMicrophoneRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      setSpeechStatus("Uploading audio to Whisper...")
      mediaRecorderRef.current.stop()
    }
  }

  const handleToggleSpeechInput = async () => {
    if (!speechSupported) {
      setSpeechSupported(false)
      setSpeechStatus("Audio recording is not supported in this browser.")
      return
    }

    if (isListening) {
      stopMicrophoneRecording()
      return
    }

    try {
      setSpeechStatus("Requesting microphone access...")
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      mediaStreamRef.current = stream
      audioChunksRef.current = []

      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : "audio/webm"

      const mediaRecorder = new MediaRecorder(stream, { mimeType })
      mediaRecorderRef.current = mediaRecorder

      mediaRecorder.ondataavailable = (event: BlobEvent) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data)
        }
      }

      mediaRecorder.onstart = () => {
        setIsListening(true)
        setSpeechStatus(`Recording... Click mic again to transcribe with ${whisperModel}.`)
      }

      mediaRecorder.onerror = () => {
        setIsListening(false)
        setSpeechStatus("Microphone recording failed.")
      }

      mediaRecorder.onstop = async () => {
        setIsListening(false)
        mediaStreamRef.current?.getTracks().forEach(track => track.stop())
        mediaStreamRef.current = null

        const audioBlob = new Blob(audioChunksRef.current, { type: mimeType })
        audioChunksRef.current = []

        if (audioBlob.size === 0) {
          setSpeechStatus("No audio captured.")
          return
        }

        try {
          await transcribeRecordedAudio(audioBlob)
        } catch (err: any) {
          console.error("Whisper transcription failed", err)
          setSpeechStatus("Whisper transcription failed.")
        } finally {
          setTimeout(() => setSpeechStatus(""), 2500)
        }
      }

      mediaRecorder.start()
    } catch (err) {
      console.error("Microphone access failed", err)
      setIsListening(false)
      setSpeechStatus("Microphone permission denied or unavailable.")
    }
  }

  const getFileIcon = (ext: string) => {
    const lowExt = ext.toLowerCase()
    if (["pdf", "docx", "txt", "md"].includes(lowExt)) return <FileText className="w-5 h-5 text-purple-400" />
    if (["png", "jpg", "jpeg", "webp", "gif"].includes(lowExt)) return <ImageIcon className="w-5 h-5 text-blue-400" />
    if (["mp3", "wav", "m4a"].includes(lowExt)) return <Music className="w-5 h-5 text-emerald-400" />
    if (["mp4", "mov", "avi"].includes(lowExt)) return <Video className="w-5 h-5 text-rose-400" />
    return <HelpCircle className="w-5 h-5 text-gray-400" />
  }

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#030712] text-gray-100">
      
      {/* 1. LEFT SIDEBAR: Configuration & Uploads */}
      <aside className="w-[380px] h-full flex flex-col glass border-r border-[#1f2937]/50 p-6 overflow-y-auto shrink-0 select-none">
        
        {/* Title / Logo */}
        <div className="flex items-center gap-3 mb-5">
          <div className="p-2.5 bg-gradient-to-tr from-purple-600 to-blue-600 rounded-xl shadow-lg shadow-purple-500/20">
            <Layers className="w-6 h-6 text-white animate-pulse-slow" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-white">GraphRAG</h1>
            <span className="text-xs text-purple-400 font-medium tracking-widest uppercase">Multimodal Client</span>
          </div>
        </div>

        {/* Ingestion & Upload Area */}
        <div className="mb-4">
          <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2.5">Multimodal Ingestion</h2>
          
          <input 
            type="file" 
            ref={fileInputRef} 
            onChange={handleFileUpload} 
            className="hidden" 
            accept=".pdf,.docx,.txt,.md,.png,.jpg,.jpeg,.webp,.mp3,.wav,.m4a,.mp4"
          />
          
          <button 
            onClick={triggerFileSelect}
            disabled={isUploading}
            className="w-full flex items-center justify-center gap-2.5 p-4 rounded-xl border border-dashed border-purple-500/30 hover:border-purple-500 bg-purple-500/5 hover:bg-purple-500/10 hover:shadow-lg hover:shadow-purple-500/5 transition-all text-sm font-medium text-purple-300"
          >
            <Upload className="w-4 h-4 shrink-0" />
            {isUploading ? "Processing Media..." : "Ingest Document / Media"}
          </button>
          
          {uploadStatus && (
            <p className="mt-2.5 text-xs text-purple-400 text-center animate-pulse">{uploadStatus}</p>
          )}
        </div>

        {/* LLM / Pipeline Tuning */}
        <div className="mb-4 space-y-3">
          <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider flex items-center gap-1.5">
            <Settings className="w-3.5 h-3.5" /> Pipeline Settings
          </h2>
          
          {/* Provider Selection */}
          <div className="space-y-1.5">
            <label className="text-xs text-gray-400">LLM Provider</label>
            <div className="grid grid-cols-2 gap-2 bg-[#090d16] p-1 rounded-lg border border-gray-800">
              <button 
                onClick={() => handleProviderChange("openrouter")}
                className={`py-1.5 text-xs font-medium rounded-md transition-all ${provider === "openrouter" ? "bg-purple-600 text-white shadow" : "text-gray-400 hover:text-gray-200"}`}
              >
                OpenRouter
              </button>
              <button 
                onClick={() => handleProviderChange("gemini")}
                className={`py-1.5 text-xs font-medium rounded-md transition-all ${provider === "gemini" ? "bg-purple-600 text-white shadow" : "text-gray-400 hover:text-gray-200"}`}
              >
                Gemini
              </button>
            </div>
          </div>

          {/* Model Selection */}
          <div className="space-y-1.5">
            <label className="text-xs text-gray-400">LLM Model</label>
            <select 
              value={model} 
              onChange={(e) => setModel(e.target.value)}
              className="w-full text-sm bg-[#090d16] border border-gray-800 p-2.5 rounded-xl text-gray-300 focus:outline-none focus:border-purple-500"
            >
              {providers[provider]?.models.map((m: string) => (
                <option key={m} value={m}>{m.split("/").pop()}</option>
              ))}
            </select>
          </div>

          {/* Whisper Selection */}
          <div className="space-y-1.5">
            <label className="text-xs text-gray-400">Whisper (STT) Model</label>
            <select 
              value={whisperModel} 
              onChange={(e) => setWhisperModel(e.target.value)}
              className="w-full text-sm bg-[#090d16] border border-gray-800 p-2.5 rounded-xl text-gray-300 focus:outline-none focus:border-purple-500"
            >
              <option value="whisper-large-v3">whisper-large-v3 (Default)</option>
              <option value="whisper-large-v3-turbo">whisper-large-v3-turbo (Fast)</option>
            </select>
          </div>

          {/* Embedding Selection */}
          <div className="space-y-1.5">
            <label className="text-xs text-gray-400">Embedding Model</label>
            <select 
              value={embeddingModel} 
              onChange={(e) => setEmbeddingModel(e.target.value)}
              className="w-full text-sm bg-[#090d16] border border-gray-800 p-2.5 rounded-xl text-gray-300 focus:outline-none focus:border-purple-500"
            >
              <option value="openai/text-embedding-3-large">openai/text-embedding-3-large (Default)</option>
              <option value="gemini-embedding-2">gemini-embedding-2 (Gemini Multimodal)</option>
              <option value="gemini-embedding-001">gemini-embedding-001 (Gemini Text)</option>
            </select>
          </div>


          {/* Graph Retrieval depth/TopK */}
          <div className="grid grid-cols-2 gap-3 pt-2">
            <div className="space-y-1.5">
              <label className="text-xs text-gray-400">Top K Chunks</label>
              <input 
                type="number" 
                value={topK} 
                onChange={(e) => setTopK(parseInt(e.target.value) || 5)}
                className="w-full text-sm bg-[#090d16] border border-gray-800 p-2 rounded-xl text-gray-300 text-center"
                min="1" 
                max="20"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs text-gray-400">Temperature</label>
              <input 
                type="number" 
                step="0.1"
                value={temperature} 
                onChange={(e) => setTemperature(parseFloat(e.target.value) || 0.7)}
                className="w-full text-sm bg-[#090d16] border border-gray-800 p-2 rounded-xl text-gray-300 text-center"
                min="0" 
                max="1.2"
              />
            </div>
          </div>
        </div>

        {/* Microservices Health Checklist */}
        <div className="mb-4 p-3.5 rounded-2xl bg-[#090d16]/60 border border-gray-800">
          <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2 flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-purple-400" /> Service Status
          </h2>
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-gray-500">API Gateway (8000)</span>
              {healthStatus ? (
                <span className="text-emerald-400 flex items-center gap-1 font-medium"><CheckCircle className="w-3 h-3" /> Online</span>
              ) : (
                <span className="text-rose-400 flex items-center gap-1 font-medium"><AlertCircle className="w-3 h-3" /> Offline</span>
              )}
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-gray-500">Neo4j Graph (7687)</span>
              {healthStatus?.services?.["retrieval-service"]?.neo4j_connected ? (
                <span className="text-emerald-400 flex items-center gap-1 font-medium"><CheckCircle className="w-3 h-3" /> Ready</span>
              ) : (
                <span className="text-amber-500 flex items-center gap-1 font-medium"><AlertCircle className="w-3 h-3" /> Stale</span>
              )}
            </div>
          </div>
        </div>

        {/* Ingested Documents List */}
        <div className="mt-4 pt-4 border-t border-gray-800/50">
          <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">Knowledge Base Nodes</h2>
          <div className="space-y-2">
            {files.length === 0 ? (
              <div className="p-5 rounded-2xl border border-dashed border-gray-800 bg-[#090d16]/30 text-center select-none">
                <Database className="w-8 h-8 text-purple-500/50 mx-auto mb-2.5 animate-pulse-slow" />
                <p className="text-xs font-semibold text-gray-300">Knowledge Base is Empty</p>
                <p className="text-[10px] text-gray-500 mt-1.5 leading-relaxed max-w-[220px] mx-auto">Upload documents in the Ingestion zone above to synchronize nodes with Neo4j.</p>
              </div>
            ) : (
              files.map((file) => (
                <div 
                  key={file.id} 
                  onClick={() => toggleDocSelection(file.id)}
                  className={`p-4 rounded-2xl flex flex-col gap-3 transition-all cursor-pointer select-none ${
                    selectedDocIds.includes(file.id) 
                      ? "bg-purple-950/10 border border-purple-500/40 shadow-md shadow-purple-500/5" 
                      : "bg-[#090d16]/50 border border-gray-800/80 hover:bg-[#090d16]"
                  }`}
                >
                  {/* Top row: Checkbox, Icon, Title and Delete button */}
                  <div className="flex items-center gap-3">
                    <input 
                      type="checkbox" 
                      checked={selectedDocIds.includes(file.id)}
                      onChange={() => toggleDocSelection(file.id)}
                      className="w-4 h-4 rounded text-purple-600 focus:ring-purple-500 bg-[#090d16] border-gray-700 shrink-0 cursor-pointer"
                      onClick={(e) => e.stopPropagation()}
                    />
                    <div className="p-2 bg-gray-800/80 rounded-xl shrink-0">
                      {getFileIcon(file.type)}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className={`text-sm font-semibold truncate ${selectedDocIds.includes(file.id) ? "text-purple-300" : "text-gray-200"}`} title={file.name}>
                        {file.name}
                      </p>
                    </div>
                    <button 
                      onClick={(e) => handleDeleteDocument(file.id, e)}
                      className="p-1.5 rounded-lg hover:bg-rose-500/10 text-gray-500 hover:text-rose-400 transition-colors shrink-0"
                      title="Delete document and clean up Neo4j graph"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Bottom row: Description & Status Tag */}
                  <div className="flex items-center justify-between text-[11px] text-gray-500 border-t border-gray-800/30 pt-2.5">
                    <span className="truncate max-w-[200px]" title={file.message || "Active node structure."}>
                      {file.message || "Active node structure."}
                    </span>
                    <div className="shrink-0">
                      {file.status === "processing" && (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-semibold bg-purple-500/10 text-purple-400 animate-pulse">Ingesting...</span>
                      )}
                      {file.status === "completed" && (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-semibold bg-emerald-500/10 text-emerald-400">Synced</span>
                      )}
                      {file.status === "failed" && (
                        <span className="px-2 py-0.5 rounded-full text-[9px] font-semibold bg-rose-500/10 text-rose-400">Failed</span>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Bottom spacer to prevent container cutoff during scroll */}
        <div className="h-10 shrink-0" />

      </aside>

      {/* 2. RIGHT CHAT CANVAS (Split Layout with real-time Graph Visualizer) */}
      <main className="flex-1 flex flex-col h-full overflow-hidden bg-gradient-to-b from-[#0b0f19] to-[#04060b]">
        
        {/* Top Header */}
        <header className="h-16 border-b border-gray-800/50 flex items-center justify-between px-8 bg-gray-900/10 backdrop-blur-md z-10 shrink-0">
          <div className="flex items-center gap-3">
            <Database className="w-5 h-5 text-purple-400" />
            <h2 className="text-sm font-semibold text-white tracking-wide">Neo4j Knowledge Retrieval Session</h2>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse"></span>
            <span className="text-xs font-medium text-gray-400">Hybrid Context Fusion Active</span>
          </div>
        </header>

        {/* Dynamic Split Area */}
        <div className="flex-1 flex overflow-hidden min-h-0">
          
          {/* Left Area: Chat Panel */}
          <div className="flex-1 flex flex-col h-full border-r border-gray-800/30 min-w-0">
            {/* Messages list */}
            <div className="flex-1 overflow-y-auto p-8 space-y-6">
              <div className="max-w-3xl mx-auto space-y-6">
                {messages.map((msg, i) => (
                  <div 
                    key={i} 
                    className={`flex gap-4 ${msg.role === "user" ? "justify-end" : "justify-start"}`}
                  >
                    {/* Avatar Icon */}
                    {msg.role === "assistant" && (
                      <div className="w-10 h-10 rounded-xl bg-purple-500/15 border border-purple-500/30 flex items-center justify-center shrink-0 shadow-lg shadow-purple-500/5 select-none">
                        <Cpu className="w-5 h-5 text-purple-400" />
                      </div>
                    )}

                    {/* Message Bubble */}
                    <div className="max-w-[85%] flex flex-col gap-1.5">
                      <div className={`p-4 rounded-2xl text-sm leading-relaxed ${
                        msg.role === "user" 
                          ? "bg-purple-600 text-white rounded-tr-none shadow-md shadow-purple-600/10" 
                        : msg.error 
                            ? "bg-rose-500/10 border border-rose-500/20 text-rose-200 rounded-tl-none" 
                            : "glass rounded-tl-none text-gray-200"
                      }`}>
                        {msg.content ? (
                          msg.role === "user" ? (
                            <div className="whitespace-pre-wrap select-text">{msg.content}</div>
                          ) : (
                            <div className="prose prose-invert max-w-none text-sm text-gray-200 select-text">
                              <ReactMarkdown
                                remarkPlugins={[remarkGfm, remarkMath]}
                                rehypePlugins={[rehypeKatex]}
                                components={{
                                  code({ node, inline, className, children, ...props }) {
                                    return inline ? (
                                      <code className="bg-[#090d16] px-1.5 py-0.5 rounded text-xs border border-gray-800 text-purple-300 font-mono" {...props}>
                                        {children}
                                      </code>
                                    ) : (
                                      <pre className="bg-[#090d16]/90 p-4 rounded-xl border border-gray-800/80 overflow-x-auto text-xs my-2 font-mono text-gray-300">
                                        <code className={className} {...props}>
                                          {children}
                                        </code>
                                      </pre>
                                    )
                                  },
                                  table({ children }) {
                                    return (
                                      <div className="overflow-x-auto my-3 border border-gray-800 rounded-xl">
                                        <table className="min-w-full divide-y divide-gray-800 bg-[#090d16]/30">
                                          {children}
                                        </table>
                                      </div>
                                    )
                                  },
                                  thead({ children }) {
                                    return <thead className="bg-[#090d16]/80">{children}</thead>
                                  },
                                  th({ children }) {
                                    return <th className="px-4 py-2 text-left text-xs font-semibold text-purple-300 uppercase tracking-wider">{children}</th>
                                  },
                                  td({ children }) {
                                    return <td className="px-4 py-2 text-xs border-t border-gray-800/40 text-gray-300">{children}</td>
                                  },
                                  p({ children }) {
                                    return <p className="mb-2 last:mb-0 leading-relaxed">{children}</p>
                                  },
                                  ul({ children }) {
                                    return <ul className="list-disc pl-5 mb-2 space-y-1">{children}</ul>
                                  },
                                  ol({ children }) {
                                    return <ol className="list-decimal pl-5 mb-2 space-y-1">{children}</ol>
                                  },
                                  li({ children }) {
                                    return <li className="leading-relaxed">{children}</li>
                                  },
                                  h1({ children }) { return <h1 className="text-lg font-bold text-white mt-4 mb-2">{children}</h1> },
                                  h2({ children }) { return <h2 className="text-base font-bold text-white mt-3 mb-1.5">{children}</h2> },
                                  h3({ children }) { return <h3 className="text-sm font-semibold text-white mt-2 mb-1">{children}</h3> },
                                }}
                              >
                                {normalizeMathMarkdown(msg.content)}
                              </ReactMarkdown>
                            </div>
                          )
                        ) : (
                          <div className="flex items-center gap-1.5 py-1 text-gray-500">
                            <span className="w-1.5 h-1.5 rounded-full bg-purple-400 animate-bounce"></span>
                            <span className="w-1.5 h-1.5 rounded-full bg-purple-400 animate-bounce [animation-delay:0.2s]"></span>
                            <span className="w-1.5 h-1.5 rounded-full bg-purple-400 animate-bounce [animation-delay:0.4s]"></span>
                          </div>
                        )}
                      </div>
                      
                      {/* Citations / Matching graph entities indicators (Only for assistant messages) */}
                      {msg.role === "assistant" && msg.content && i > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 px-1">
                          <span className="text-[10px] text-gray-500 uppercase tracking-widest mr-1 font-semibold">Matched Graph:</span>
                          <span className="px-2 py-0.5 rounded-md bg-[#090d16]/80 border border-gray-800 text-[10px] text-purple-300 font-semibold tracking-wide">Document</span>
                          <span className="px-2 py-0.5 rounded-md bg-[#090d16]/80 border border-gray-800 text-[10px] text-purple-300 font-semibold tracking-wide">Chunk</span>
                          <span className="px-2 py-0.5 rounded-md bg-[#090d16]/80 border border-gray-800 text-[10px] text-blue-300 font-semibold tracking-wide">Entity</span>
                          <span className="px-2 py-0.5 rounded-md bg-[#090d16]/80 border border-gray-800 text-[10px] text-emerald-300 font-semibold tracking-wide">ModalityMetadata</span>
                        </div>
                      )}
                    </div>

                    {msg.role === "user" && (
                      <div className="w-10 h-10 rounded-xl bg-gray-800 border border-gray-700 flex items-center justify-center shrink-0 select-none">
                        <span className="text-xs font-bold text-purple-400 uppercase">ME</span>
                      </div>
                    )}
                  </div>
                ))}
                <div ref={chatEndRef} />
              </div>
            </div>

            {/* Prompt Input Control Area */}
            <footer className="p-6 border-t border-gray-800/40 bg-[#06080e]/60 backdrop-blur-lg shrink-0">
              <div className="max-w-3xl mx-auto">
                <form onSubmit={handleSendMessage} className="relative flex items-center">
                  <input 
                    type="text" 
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    disabled={isGenerating}
                    placeholder="Ask about your knowledge graph, documents, audio transcription, or tables..."
                    className="w-full pl-6 pr-24 py-4 rounded-2xl glass-input text-sm placeholder-gray-500 focus:outline-none"
                  />
                  <div className="absolute right-3 flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleToggleSpeechInput}
                      disabled={!speechSupported || isGenerating}
                      title={speechSupported ? "Speak to fill the prompt" : "Speech recognition not supported"}
                      title={speechSupported ? `Record audio and transcribe with ${whisperModel}` : "Audio recording not supported"}
                      className={`p-2 rounded-xl transition-all ${
                        isListening
                          ? "bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30"
                          : "hover:bg-gray-800 text-gray-400 hover:text-gray-200"
                      } disabled:bg-gray-900 disabled:text-gray-700`}
                    >
                      <Mic className={`w-5 h-5 ${isListening ? "animate-pulse" : ""}`} />
                    </button>
                    <button 
                      type="button"
                      onClick={triggerFileSelect}
                      title="Quick Ingest File"
                      className="p-2 hover:bg-gray-800 rounded-xl transition-all text-gray-400 hover:text-gray-200"
                    >
                      <Plus className="w-5 h-5" />
                    </button>
                    <button 
                      type="submit"
                      disabled={!query.trim() || isGenerating}
                      className="p-3 bg-purple-600 hover:bg-purple-500 disabled:bg-gray-800 disabled:text-gray-600 rounded-xl text-white shadow-lg shadow-purple-600/10 hover:shadow-purple-500/20 hover:scale-105 active:scale-95 transition-all"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  </div>
                </form>
                <div className="flex items-center justify-between mt-3 px-2">
                  <div className="flex flex-col">
                    <p className="text-[10px] text-gray-600">
                      Streaming response. System blends vector similarity scores with adjacency paths.
                    </p>
                    {speechStatus && (
                      <p className={`text-[10px] mt-1 ${isListening ? "text-emerald-400" : "text-amber-400"}`}>
                        {speechStatus}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-4 text-[10px] text-gray-500 font-medium">
                    <span>Model: {model.split("/").pop()}</span>
                    <span>STT: {whisperModel}</span>
                  </div>
                </div>
              </div>
            </footer>
          </div>

          {/* Right Area: Interactive Graph Visualizer */}
          <div className="w-[400px] h-full flex flex-col p-6 overflow-hidden shrink-0 select-none bg-gradient-to-b from-[#0b0e17] to-[#04060b]">
            <div className="flex items-center gap-2 mb-4 shrink-0">
              <Database className="w-5 h-5 text-purple-400" />
              <h2 className="text-sm font-semibold text-white tracking-wide">Knowledge Graph Subgraph</h2>
            </div>

            <div className="flex items-center gap-2 mb-3 shrink-0">
              <button
                type="button"
                onClick={() => zoomGraph(1.15)}
                className="px-2.5 py-1 rounded-lg border border-gray-800 bg-[#090d16]/70 text-[11px] font-semibold text-gray-300 hover:text-white hover:border-gray-700 transition-colors"
              >
                Zoom In
              </button>
              <button
                type="button"
                onClick={() => zoomGraph(0.87)}
                className="px-2.5 py-1 rounded-lg border border-gray-800 bg-[#090d16]/70 text-[11px] font-semibold text-gray-300 hover:text-white hover:border-gray-700 transition-colors"
              >
                Zoom Out
              </button>
              <button
                type="button"
                onClick={fitGraphToViewport}
                className="px-2.5 py-1 rounded-lg border border-gray-800 bg-[#090d16]/70 text-[11px] font-semibold text-gray-300 hover:text-white hover:border-gray-700 transition-colors"
              >
                Fit
              </button>
              <button
                type="button"
                onClick={resetGraphViewport}
                className="px-2.5 py-1 rounded-lg border border-gray-800 bg-[#090d16]/70 text-[11px] font-semibold text-gray-300 hover:text-white hover:border-gray-700 transition-colors"
              >
                Reset
              </button>
              <span className="ml-auto text-[10px] text-gray-500">
                Drag canvas to pan • Wheel to zoom • Drag node to move
              </span>
            </div>
            
            <div className="flex-1 relative bg-[#03050a]/60 rounded-2xl border border-gray-800/80 overflow-hidden min-h-0 shadow-inner">
              {activeGraph.nodes.length === 0 ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center text-gray-500">
                  <Activity className="w-8 h-8 text-gray-800 mb-2 animate-pulse" />
                  <p className="text-xs font-semibold">Ready to visualize Neo4j Triplets</p>
                  <p className="text-[10px] text-gray-600 mt-1 max-w-[200px]">Send a query to retrieve the active reasoning subgraph dynamically.</p>
                </div>
              ) : (
                <svg 
                  ref={graphSvgRef}
                  className="w-full h-full cursor-grab active:cursor-grabbing"
                  onMouseDown={handleGraphMouseDown}
                  onMouseMove={handleMouseMove}
                  onMouseUp={handleMouseUp}
                  onMouseLeave={handleMouseUp}
                  onWheel={handleGraphWheel}
                >
                  {/* Neon radial glow filter */}
                  <defs>
                    <filter id="glow-emerald" x="-20%" y="-20%" width="140%" height="140%">
                      <feGaussianBlur stdDeviation="3" result="blur" />
                      <feComposite in="SourceGraphic" in2="blur" operator="over" />
                    </filter>
                    <filter id="glow-blue" x="-20%" y="-20%" width="140%" height="140%">
                      <feGaussianBlur stdDeviation="3" result="blur" />
                      <feComposite in="SourceGraphic" in2="blur" operator="over" />
                    </filter>
                  </defs>

                  <g transform={`translate(${graphViewport.x}, ${graphViewport.y}) scale(${graphViewport.scale})`}>
                    {/* Links / spring connections */}
                    {activeGraph.links.map((link, idx) => {
                      const s = activeGraph.nodes.find(n => n.id === link.source)
                      const t = activeGraph.nodes.find(n => n.id === link.target)
                      if (!s || !t) return null
                      return (
                        <g key={idx}>
                          <line 
                            x1={s.x} y1={s.y} 
                            x2={t.x} y2={t.y} 
                            className="stroke-gray-800 stroke-[1.5] transition-all"
                          />
                          {link.label && (
                            <text 
                              x={(s.x + t.x) / 2} 
                              y={(s.y + t.y) / 2 - 4} 
                              className="fill-gray-600 text-[8px] font-bold text-center select-none"
                              textAnchor="middle"
                            >
                              {link.label}
                            </text>
                          )}
                        </g>
                      )
                    })}

                    {/* Physics Nodes */}
                    {activeGraph.nodes.map((node) => (
                      <g 
                        key={node.id}
                        transform={`translate(${node.x}, ${node.y})`}
                        onMouseDown={(e) => handleMouseDown(node.id, e)}
                        onClick={() => setSelectedNode(node)}
                        className="cursor-pointer group"
                      >
                        <circle 
                          r={node.type === "chunk" ? 6 : node.type === "entity" ? 10 : 8}
                          className={`transition-all duration-150 ${
                            node.type === "chunk" 
                              ? "fill-blue-600 stroke-blue-500/30 group-hover:fill-blue-400 group-hover:scale-125" 
                              : node.type === "entity" 
                                ? "fill-emerald-600 stroke-emerald-500/30 group-hover:fill-emerald-400 group-hover:scale-125" 
                                : "fill-rose-600 stroke-rose-500/30 group-hover:fill-rose-400 group-hover:scale-125"
                          } stroke-4 shadow-lg`}
                          filter={node.type === "entity" ? "url(#glow-emerald)" : "url(#glow-blue)"}
                        />
                        <text 
                          y={node.type === "chunk" ? -10 : -14}
                          className="fill-gray-400 text-[9px] font-bold select-none opacity-80 group-hover:opacity-100 group-hover:fill-white transition-all"
                          textAnchor="middle"
                        >
                          {node.label.length > 15 ? `${node.label.substring(0, 12)}...` : node.label}
                        </text>
                      </g>
                    ))}
                  </g>
                </svg>
              )}
            </div>

            {/* Selected Node Details Box */}
            <div className="h-44 mt-4 bg-[#090d16]/60 border border-gray-800/80 rounded-2xl p-4 overflow-y-auto shrink-0 shadow-inner">
              {selectedNode ? (
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="text-xs font-extrabold text-white uppercase tracking-wider truncate max-w-[200px]">{selectedNode.label}</h3>
                    <span className={`px-2 py-0.5 rounded-full text-[8px] font-extrabold ${
                      selectedNode.type === "chunk" 
                        ? "bg-blue-500/10 text-blue-400" 
                        : selectedNode.type === "entity" 
                          ? "bg-emerald-500/10 text-emerald-400" 
                          : "bg-rose-500/10 text-rose-400"
                    }`}>
                      {selectedNode.type.toUpperCase()} {selectedNode.entityType ? `(${selectedNode.entityType})` : ""}
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-gray-400 whitespace-pre-wrap font-medium">
                    {selectedNode.details || "No details or descriptions matched."}
                  </p>
                </div>
              ) : (
                <div className="h-full flex items-center justify-center text-center text-[11px] text-gray-600 font-medium">
                  Click any graph node (Chunk, Entity, Modality) in the active view to browse its Neo4j properties and metadata contents.
                </div>
              )}
            </div>

          </div>

        </div>

      </main>

    </div>
  )
}
