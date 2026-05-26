import dotenv from "dotenv";
dotenv.config();
import KJUR from "jsrsasign";

export function generateJwt() {
    const iat = Math.round(new Date().getTime() / 1000) - 30;
    const exp = iat + 60 * 60 * 2;
    const oHeader = { alg: "HS256", typ: "JWT" };

    const oPayload = {
        iss: process.env.ZOOM_API_KEY,
        iat: iat,
        exp: exp,
    };

    const sHeader = JSON.stringify(oHeader);
    const sPayload = JSON.stringify(oPayload);
    const API_JWT = KJUR.jws.JWS.sign(
        "HS256",
        sHeader,
        sPayload,
        process.env.ZOOM_API_SECRET,
    );

    return API_JWT;
};