import React, { useEffect, useRef, useState } from 'react';
import { Eraser, PenTool, Type } from 'lucide-react';

export interface SignatureValue {
  mode: 'drawn' | 'typed';
  dataUrl: string;
  typedName: string;
  hasDrawn: boolean;
}

interface SignaturePadProps {
  defaultName?: string;
  valueKey?: string;
  label?: string;
  onChange: (val: SignatureValue) => void;
}

export function SignaturePad({
  defaultName = '',
  valueKey = 'default',
  label = 'Signature',
  onChange,
}: SignaturePadProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [mode, setMode] = useState<'drawn' | 'typed'>('drawn');
  const [isDrawing, setIsDrawing] = useState(false);
  const [hasDrawn, setHasDrawn] = useState(false);
  const [typedName, setTypedName] = useState(defaultName);

  useEffect(() => {
    setHasDrawn(false);
    setTypedName(defaultName);
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    onChange({
      mode: 'drawn',
      dataUrl: '',
      typedName: defaultName,
      hasDrawn: false,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [valueKey, defaultName]);

  const emit = (nextMode: 'drawn' | 'typed', drawn: boolean, typed: string) => {
    const dataUrl =
      nextMode === 'drawn' && drawn && canvasRef.current
        ? canvasRef.current.toDataURL('image/png')
        : '';
    onChange({
      mode: nextMode,
      dataUrl,
      typedName: typed,
      hasDrawn: drawn,
    });
  };

  const getCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) * (canvas.width / rect.width),
      y: (e.clientY - rect.top) * (canvas.height / rect.height),
    };
  };

  const startDraw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { x, y } = getCoords(e);
    ctx.strokeStyle = '#0f2544';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    setIsDrawing(true);
    setHasDrawn(true);
  };

  const moveDraw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { x, y } = getCoords(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const endDraw = () => {
    if (!isDrawing) return;
    setIsDrawing(false);
    emit('drawn', true, typedName);
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    setHasDrawn(false);
    emit('drawn', false, typedName);
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="block text-xs font-medium text-slate-700">{label} *</label>
        <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded border border-slate-200">
          <button
            type="button"
            onClick={() => {
              setMode('drawn');
              emit('drawn', hasDrawn, typedName);
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
              mode === 'drawn' ? 'bg-white text-navy-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            <PenTool className="w-3 h-3" />
            Draw
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('typed');
              emit('typed', hasDrawn, typedName);
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded cursor-pointer ${
              mode === 'typed' ? 'bg-white text-navy-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            <Type className="w-3 h-3" />
            Type
          </button>
        </div>
      </div>

      {mode === 'drawn' ? (
        <div className="space-y-1.5">
          <div className="relative bg-white border border-slate-300 rounded-md overflow-hidden">
            <canvas
              ref={canvasRef}
              width={520}
              height={130}
              onPointerDown={startDraw}
              onPointerMove={moveDraw}
              onPointerUp={endDraw}
              onPointerCancel={endDraw}
              className="w-full h-28 touch-none cursor-crosshair block"
            />
            {!hasDrawn && (
              <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-slate-400">
                Sign here with mouse or touch
              </span>
            )}
          </div>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={clearCanvas}
              className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-navy-900 cursor-pointer"
            >
              <Eraser className="w-3.5 h-3.5" />
              Clear signature
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-1.5">
          <input
            type="text"
            maxLength={100}
            value={typedName}
            onChange={(e) => {
              const v = e.target.value;
              setTypedName(v);
              emit('typed', hasDrawn, v);
            }}
            placeholder="Full name for signature..."
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
          />
          {typedName.trim() && (
            <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-md">
              <p className="text-[10px] uppercase tracking-wider text-slate-400">Preview</p>
              <p className="text-lg italic font-serif text-navy-900">{typedName}</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
