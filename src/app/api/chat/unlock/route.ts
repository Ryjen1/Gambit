import { unlockGambit } from "@/lib/gambit-access";

export function POST(request: Request) {
  return unlockGambit(request);
}
