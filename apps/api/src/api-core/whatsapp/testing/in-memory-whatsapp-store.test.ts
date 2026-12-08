import { InMemoryWhatsAppStore } from "./whatsapp-test-kit";
import { whatsAppReaderContract } from "./whatsapp-reader.contract";

whatsAppReaderContract("InMemoryWhatsAppStore", () => new InMemoryWhatsAppStore());
