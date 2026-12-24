import { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { QueueContext, useSocket } from './contexts';
import { Loader2, X } from 'lucide-react';

export const QueueProvider = ({ children }) => {
  const socket = useSocket();
  const navigate = useNavigate();
  const location = useLocation();

  const [isQueueing, setIsQueueing] = useState(false);
  const [notice, setNotice] = useState('');
  const [queueTime, setQueueTime] = useState(0);

  // Global Timer Loop
  useEffect(() => {
    let interval;
    if (isQueueing) {
      interval = setInterval(() => setQueueTime((prev) => prev + 1), 1000);
    }
    return () => clearInterval(interval);
  }, [isQueueing]);

  // Global Match Found Listener (Triggers no matter what page you are on)
  useEffect(() => {
    if (!socket) return;
    const handleMatchFound = ({ roomId }) => {
      setIsQueueing(false);
      navigate(`/contest/${roomId}`);
    };

    const reset = () => setIsQueueing(false);
    const warn = (message) => {
      reset();
      setNotice(message);
    };
    const offline = () => warn('Connection lost. Rejoin the queue after reconnecting.');
    const clear = () => setNotice('');
    socket.on('match_found', handleMatchFound);
    socket.on('match_error', warn);
    socket.on('disconnect', offline);
    socket.on('connect_error', offline);
    socket.on('connect', clear);
    return () => {
      socket.off('match_found', handleMatchFound);
      socket.off('match_error', warn);
      socket.off('disconnect', offline);
      socket.off('connect_error', offline);
      socket.off('connect', clear);
    };
  }, [socket, navigate]);

  const joinQueue = (preferences) => {
    if (!socket?.connected) return setNotice('Waiting for the arena server. Please try again.');
    if (!isQueueing) {
      setQueueTime(0);
      setNotice('');
      socket.emit('join_queue', preferences);
      setIsQueueing(true);
    }
  };

  const leaveQueue = () => {
    if (socket) {
      socket.emit('leave_queue');
      setIsQueueing(false);
    }
  };

  const formatTime = (seconds) => {
    const m = Math.floor(seconds / 60)
      .toString()
      .padStart(2, '0');
    const s = (seconds % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  // Only show the floating banner if they are queueing AND navigating other pages
  // Adjust '/contest' to whatever route your Contest.jsx is rendered on
  const showFloatingBanner = isQueueing && location.pathname !== '/contest';

  return (
    <QueueContext.Provider value={{ isQueueing, queueTime, joinQueue, leaveQueue, formatTime }}>
      {children}
      {notice && (
        <div
          role="alert"
          className="fixed bottom-4 left-4 right-4 z-[120] bg-zinc-900 p-4 text-amber-300 rounded-xl"
        >
          {notice}{' '}
          <button className="underline" onClick={() => setNotice('')}>
            Dismiss
          </button>
        </div>
      )}

      {/* Sleak Global Floating Banner */}
      {showFloatingBanner && (
        <div className="fixed bottom-4 right-2 z-[100] bg-[#0a0a0a] border border-amber-500/30 rounded-2xl p-4 shadow-[0_0_40px_rgba(245,158,11,0.15)] flex items-center space-x-5 animate-in slide-in-from-bottom-8 font-sans">
          <div className="w-12 h-12 bg-[#111] rounded-xl flex items-center justify-center border border-white/5 shadow-inner">
            <Loader2 size={24} className="text-amber-500 animate-spin" strokeWidth={2.5} />
          </div>
          <div className="flex flex-col pr-2">
            <span className="text-white font-bold text-sm tracking-wide uppercase">Queue Active</span>
            <span className="text-amber-500 font-mono text-xs font-bold tracking-widest mt-0.5">
              {formatTime(queueTime)}
            </span>
          </div>
          <div className="pl-5 border-l border-white/10 h-10 flex items-center">
            <button
              aria-label="Leave queue"
              onClick={leaveQueue}
              className="p-2 hover:bg-white/5 rounded-lg text-neutral-500 hover:text-rose-500 transition-colors"
            >
              <X size={20} strokeWidth={2.5} />
            </button>
          </div>
        </div>
      )}
    </QueueContext.Provider>
  );
};
