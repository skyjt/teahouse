/* Small interface to upstream ENet 1.3.18. A slot is valid only until its disconnect event. */
#include <enet/enet.h>
#include <stdint.h>
#include <string.h>

/* Classic may keep an inbound and an outbound connection for the same contact. */
#define PEERS (2 * 1024)
#define FRAME_LIMIT (64 * 1024)

ENetHost *nwt_open(const char *ip, uint16_t port) {
    ENetAddress address;
    if (enet_initialize() < 0) return NULL;
    if (enet_address_set_host_ip(&address, ip) < 0) { enet_deinitialize(); return NULL; }
    address.port = port;
    ENetHost *host = enet_host_create(&address, PEERS, 1, 0, 0);
    if (!host) { enet_deinitialize(); return NULL; }
    host->maximumPacketSize = FRAME_LIMIT;
    host->maximumWaitingData = 4 * FRAME_LIMIT;
    return host;
}

int nwt_connect(ENetHost *host, const char *ip, uint16_t port) {
    ENetAddress address;
    if (enet_address_set_host_ip(&address, ip) < 0) return -1;
    address.port = port;
    ENetPeer *peer = enet_host_connect(host, &address, 1, 0);
    return peer ? (int)(peer - host->peers) : -1;
}

int nwt_next(ENetHost *host, int *slot, char *ip, uint16_t *port, void *data, size_t *size) {
    ENetEvent event;
    int rc = enet_host_service(host, &event, 0);
    if (rc <= 0) return rc;
    *slot = (int)(event.peer - host->peers);
    enet_address_get_host_ip(&event.peer->address, ip, 16);
    *port = event.peer->address.port;
    *size = 0;
    if (event.type == ENET_EVENT_TYPE_RECEIVE) {
        if (event.channelID == 0 && event.packet->dataLength <= FRAME_LIMIT) {
            *size = event.packet->dataLength;
            memcpy(data, event.packet->data, *size);
        }
        enet_packet_destroy(event.packet);
    }
    return (int)event.type;
}

int nwt_send(ENetHost *host, int slot, const void *data, size_t size) {
    if (slot < 0 || (size_t)slot >= host->peerCount || !size || size > FRAME_LIMIT) return 0;
    ENetPeer *peer = &host->peers[slot];
    if (peer->state != ENET_PEER_STATE_CONNECTED || peer->reliableDataInTransit > 4 * FRAME_LIMIT) return 0;
    ENetPacket *packet = enet_packet_create(data, size, ENET_PACKET_FLAG_RELIABLE);
    if (!packet) return 0;
    if (enet_peer_send(peer, 0, packet) < 0) { enet_packet_destroy(packet); return 0; }
    return 1;
}

void nwt_drop(ENetHost *host, int slot) {
    if (slot >= 0 && (size_t)slot < host->peerCount) enet_peer_reset(&host->peers[slot]);
}
void nwt_close(ENetHost *host) {
    /* Send the application quit first, then notify every surviving transport direction. */
    enet_host_flush(host);
    for (size_t slot = 0; slot < host->peerCount; ++slot) {
        ENetPeer *peer = &host->peers[slot];
        if (peer->state == ENET_PEER_STATE_CONNECTED) enet_peer_disconnect(peer, 0);
    }
    enet_host_flush(host);
    enet_host_destroy(host);
    enet_deinitialize();
}
