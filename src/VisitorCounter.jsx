import React, { useEffect, useState } from "react";
import { Eye } from "lucide-react";
import { supabase } from "./lib/supabaseClient";

// Share each page's in-flight request so remounts can display the same count
// without counting the visit again.
const visitRequests = new Map();

function countVisit(page) {
  if (!visitRequests.has(page)) {
    const request = (async () => {
      try {
        const { data, error } = await supabase.rpc("bump_visitor_count", { page_key: page });
        if (error) throw error;
        const count = Number(data);
        if (data == null || !Number.isFinite(count) || count < 0) throw new Error("Invalid visit count");
        return count;
      } catch (error) {
        console.error("Visitor count error:", error);
        visitRequests.delete(page);
        return null;
      }
    })();
    visitRequests.set(page, request);
  }
  return visitRequests.get(page);
}

export default function VisitorCounter({ page, className = "" }) {
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    countVisit(page).then(count => {
      if (active) setResult({ page, count });
    });
    return () => { active = false; };
  }, [page]);

  const count = result?.page === page ? result.count : null;
  if (count == null) return null;

  return (
    <span className={`inline-flex items-center gap-1.5 ${className}`}>
      <Eye className="h-3.5 w-3.5 text-amber-300" />
      {count.toLocaleString()} visits
    </span>
  );
}
