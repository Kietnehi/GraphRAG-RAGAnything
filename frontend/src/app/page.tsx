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
  Plus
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

export default function ChatbotApp() {
  // Config state
  const [provider, setProvider] = useState<string>("openrouter")
  const [model, setModel] = useState<string>("openai/gpt-4o-mini")
  const [whisperModel, setWhisperModel] = useState<string>("whisper-large-v3")
  const [temperature, setTemperature] = useState<number>(0.7)
  const [topK, setTopK] = useState<number>(5)

  // API Status & Options
  const [healthStatus, setHealthStatus] = useState<any>(null)
  const [providers, setProviders] = useState<any>({
    openrouter: { name: "OpenRouter", models: ["openai/gpt-4o-mini"] },
    gemini: { name: "Google Gemini", models: ["gemini-3.5-flash"] }
  })
  
  // App UI State
  const [query, setQuery] = useState<string>("")
  const [messages, setMessages] = useState<Message[]>([
    {
      role: "assistant",
      content: "Hello! I am Antigravity, your Multimodal GraphRAG AI Architect. Upload your documents, images, audio, or video files, and I'll build a semantic Knowledge Graph in Neo4j to query and answer your questions with perfect reference. How can I help you today?"
    }
  ])
  const [files, setFiles] = useState<IngestedFile[]>([])
  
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

  // Refs
  const chatEndRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  // Auto-scroll chat
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [messages])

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
    setDraggedNode(nodeId)
    e.preventDefault()
  }

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!draggedNode) return
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    setActiveGraph(prev => {
      const nodes = prev.nodes.map(n => {
        if (n.id === draggedNode) {
          return { ...n, x, y, vx: 0, vy: 0 }
        }
        return n
      })
      return { ...prev, nodes }
    })
  }

  const handleMouseUp = () => {
    setDraggedNode(null)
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

  // Handle file uploads
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const uploadedFile = e.target.files?.[0]
    if (!uploadedFile) return

    setIsUploading(true)
    setUploadStatus("Uploading file to Ingestion Gateway...")

    const formData = new FormData()
    formData.append("file", uploadedFile)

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
        status: "completed",
        id: data.document_id || f.id,
        message: "Successfully loaded, chunked, and mapped to Neo4j Graph!"
      } : f))

      setUploadStatus("Success! Knowledge Graph building in progress.")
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
          embedding_model: "openai/text-embedding-3-large",
          top_k: topK,
          temperature: temperature,
          max_tokens: 1024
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
      <aside className="w-80 h-full flex flex-col glass border-r border-[#1f2937]/50 p-6 overflow-y-auto shrink-0 select-none">
        
        {/* Title / Logo */}
        <div className="flex items-center gap-3 mb-8">
          <div className="p-2.5 bg-gradient-to-tr from-purple-600 to-blue-600 rounded-xl shadow-lg shadow-purple-500/20">
            <Layers className="w-6 h-6 text-white animate-pulse-slow" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-white">GraphRAG</h1>
            <span className="text-xs text-purple-400 font-medium tracking-widest uppercase">Multimodal Client</span>
          </div>
        </div>

        {/* Ingestion & Upload Area */}
        <div className="mb-6">
          <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">Multimodal Ingestion</h2>
          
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
        <div className="mb-6 space-y-4">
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
        <div className="mb-6 p-4 rounded-2xl bg-[#090d16]/60 border border-gray-800">
          <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3 flex items-center gap-1.5">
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
        <div className="flex-1 flex flex-col min-h-0">
          <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3 shrink-0">Knowledge Base Nodes</h2>
          <div className="flex-1 overflow-y-auto space-y-2 pr-1 min-h-0">
            {files.length === 0 ? (
              <p className="text-xs text-gray-600 text-center py-6">No media nodes registered in Knowledge Graph.</p>
            ) : (
              files.map((file) => (
                <div key={file.id} className="p-3 rounded-xl bg-[#090d16]/50 border border-gray-800/80 flex items-start gap-3 transition-all hover:bg-[#090d16]">
                  <div className="p-2 bg-gray-800/80 rounded-lg shrink-0">
                    {getFileIcon(file.type)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-gray-200 truncate">{file.name}</p>
                    <p className="text-[10px] text-gray-500 mt-1 truncate">{file.message || "Active node structure."}</p>
                    {file.status === "processing" && (
                      <span className="inline-block mt-1.5 px-2 py-0.5 rounded-full text-[9px] font-semibold bg-purple-500/10 text-purple-400 animate-pulse">Ingesting...</span>
                    )}
                    {file.status === "completed" && (
                      <span className="inline-block mt-1.5 px-2 py-0.5 rounded-full text-[9px] font-semibold bg-emerald-500/10 text-emerald-400">Neo4j Synced</span>
                    )}
                    {file.status === "failed" && (
                      <span className="inline-block mt-1.5 px-2 py-0.5 rounded-full text-[9px] font-semibold bg-rose-500/10 text-rose-400">Failed</span>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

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
                            <div className="whitespace-pre-wrap">{msg.content}</div>
                          ) : (
                            <div className="prose prose-invert max-w-none text-sm text-gray-200">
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
                                {msg.content}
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
                  <p className="text-[10px] text-gray-600">
                    Streaming response. System blends vector similarity scores with adjacency paths.
                  </p>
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
            
            <div className="flex-1 relative bg-[#03050a]/60 rounded-2xl border border-gray-800/80 overflow-hidden min-h-0 shadow-inner">
              {activeGraph.nodes.length === 0 ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center text-gray-500">
                  <Activity className="w-8 h-8 text-gray-800 mb-2 animate-pulse" />
                  <p className="text-xs font-semibold">Ready to visualize Neo4j Triplets</p>
                  <p className="text-[10px] text-gray-600 mt-1 max-w-[200px]">Send a query to retrieve the active reasoning subgraph dynamically.</p>
                </div>
              ) : (
                <svg 
                  className="w-full h-full cursor-grab active:cursor-grabbing"
                  onMouseMove={handleMouseMove}
                  onMouseUp={handleMouseUp}
                  onMouseLeave={handleMouseUp}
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
