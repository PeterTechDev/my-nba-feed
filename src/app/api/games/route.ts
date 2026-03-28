import { NextRequest, NextResponse } from "next/server";
import { getNBASeason } from "@/lib/nbaDate";

const BDL_BASE = "https://api.balldontlie.io/v1";

interface BDLGame {
  id: number;
  date: string;
  status: string;
  home_team: { id: number; name: string; abbreviation: string };
  visitor_team: { id: number; name: string; abbreviation: string };
  home_team_score: number;
  visitor_team_score: number;
}

function isFinalStatus(status: string): boolean {
  return status.trim().toLowerCase().startsWith("final");
}

function isCurrentStatus(game: BDLGame, now: Date): boolean {
  const normalizedStatus = game.status.trim().toLowerCase();
  if (!normalizedStatus || isFinalStatus(game.status)) return false;
  if (normalizedStatus === "scheduled" || normalizedStatus === "postponed") {
    return new Date(game.date) <= now;
  }

  return true;
}

export async function GET(req: NextRequest) {
  const teamId = req.nextUrl.searchParams.get("teamId");
  if (!teamId) {
    return NextResponse.json({ error: "teamId required" }, { status: 400 });
  }

  const key = process.env.BALLDONTLIE_KEY || "";
  if (!key) {
    return NextResponse.json(
      { error: "API key not configured", lastGame: null, currentGame: null, nextGame: null, record: { wins: 0, losses: 0 } },
      { status: 503 }
    );
  }

  const season = getNBASeason();
  const url = `${BDL_BASE}/games?team_ids[]=${teamId}&seasons[]=${season}&per_page=100`;

  try {
    const res = await fetch(url, {
      headers: { Authorization: key },
      next: { revalidate: 300 },
    });

    if (!res.ok) {
      const status = res.status;
      return NextResponse.json(
        { error: `BallDontLie API returned ${status}`, lastGame: null, currentGame: null, nextGame: null, record: { wins: 0, losses: 0 } },
        { status: 502 }
      );
    }

    const json = await res.json();
    const games: BDLGame[] = json.data || [];
    const now = new Date();
    const tid = parseInt(teamId);

    // Process into GameInfo format
    const toInfo = (g: BDLGame) => {
      const isHome = g.home_team.id === tid;
      const teamScore = isHome ? g.home_team_score : g.visitor_team_score;
      const oppScore = isHome ? g.visitor_team_score : g.home_team_score;
      return {
        id: g.id,
        date: g.date,
        status: g.status,
        homeTeam: g.home_team,
        awayTeam: g.visitor_team,
        homeScore: g.home_team_score,
        awayScore: g.visitor_team_score,
        isHome,
        won: isFinalStatus(g.status) ? teamScore > oppScore : undefined,
      };
    };

    // Last game (most recent finished)
    const finished = games
      .filter((g) => isFinalStatus(g.status) && new Date(g.date) <= now)
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
    const lastGame = finished.length > 0 ? toInfo(finished[0]) : null;

    const current = games
      .filter((g) => isCurrentStatus(g, now))
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    const currentGame = current.length > 0 ? toInfo(current[0]) : null;

    // Next game (soonest upcoming)
    const upcoming = games
      .filter((g) => !isFinalStatus(g.status) && new Date(g.date) > now)
      .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    const nextGame = upcoming.length > 0 ? toInfo(upcoming[0]) : null;

    // Record
    let wins = 0, losses = 0;
    for (const g of games) {
      if (!isFinalStatus(g.status)) continue;
      const isHome = g.home_team.id === tid;
      const ts = isHome ? g.home_team_score : g.visitor_team_score;
      const os = isHome ? g.visitor_team_score : g.home_team_score;
      if (ts > os) wins++;
      else losses++;
    }

    return NextResponse.json({ lastGame, currentGame, nextGame, record: { wins, losses }, error: null });
  } catch {
    return NextResponse.json(
      { error: "Failed to fetch game data", lastGame: null, currentGame: null, nextGame: null, record: { wins: 0, losses: 0 } },
      { status: 500 }
    );
  }
}
