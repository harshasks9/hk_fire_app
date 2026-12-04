import { HtApp } from "@/components/ht/HtApp";
import { HtDataProvider } from "@/components/ht/data";
import { HT_DATA } from "@/lib/ht/htData";

export default function HomeTheaterRoom() {
  return (
    <HtDataProvider data={HT_DATA}>
      <HtApp />
    </HtDataProvider>
  );
}
