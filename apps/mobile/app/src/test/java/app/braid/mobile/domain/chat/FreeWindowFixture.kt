package app.braid.mobile.domain.chat

import app.braid.mobile.domain.agenda.FreeWindow
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long

/** A janela livre como as fixtures do chat a escrevem. */
fun freeWindowOf(json: JsonObject) =
    FreeWindow(
        dayKey = json.getValue("dayKey").jsonPrimitive.content,
        startMs = json.getValue("startMs").jsonPrimitive.long,
        endMs = json.getValue("endMs").jsonPrimitive.long,
        minutes = json.getValue("minutes").jsonPrimitive.int,
        endsAtMidnight = json.getValue("endsAtMidnight").jsonPrimitive.boolean,
    )
