import { useCellData } from "./hooks/useCellData";

function App() {
  const { cells, stale } = useCellData();

  return (
    <div className="min-h-screen bg-slate-100 p-6">
      <h1 className="text-2xl font-bold text-slate-800 mb-4">CellGuard 대시보드</h1>
      {stale && (
        <div className="bg-red-100 text-red-700 p-2 rounded mb-4">
          데이터 수신 중단
        </div>
      )}
      <div className="grid grid-cols-4 gap-4">
        {cells.map((c) => (
          <div key={c.cellId} className={`p-4 rounded bg-white border-l-4 ${
            c.status === "abnormal" ? "border-red-500"
            : c.status === "warning" ? "border-amber-500"
            : "border-green-500"}`}>
            <div className="font-semibold">Cell {c.cellId}</div>
            <div className="text-sm text-slate-600">{c.voltage} V</div>
            <div className="text-sm text-slate-600">{c.temperature} °C</div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default App;